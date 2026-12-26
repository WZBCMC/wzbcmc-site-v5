'use strict';
// Receiver-space irradiance in half-block cells. All positions are world x,y,z.
// Read vertical panes before the camera removes edge-on triangles.
const reach = 22,
  fade = 9,
  room = 5;
const clamp = (x) => Math.max(0, Math.min(1, x));
const mood = (x, z) => {
  const v = Math.sin(Math.floor(x / room) * 127.1 + Math.floor(z / room) * 311.7) * 43758.5453;
  return 0.12 + 0.88 * (v - Math.floor(v)) ** 1.6;
};
const cell = (x, y, z) => [Math.floor(x), Math.floor(y), Math.floor(z)].join(',');
const directions = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

// Gather once for the entire scene, including vertical faces invisible to
// the camera. An outward ray must clear the balcony before it can emit.
function sources(groups, table, lamps, { left, top, w, solid: roof }, looks) {
  const index = (x, z) => Math.floor((z - top) * 2) * w + Math.floor((x - left) * 2);
  const emitters = new Map(),
    windows = new Map(),
    porches = new Map();
  for (const {
    faces: b,
    origin: [ox, oy, oz],
  } of groups) {
    for (let i = 0; i < b.length; i += 112) {
      const m = table[b.readUInt16LE(i + 24)],
        o = b[i + 16] / 15,
        block = b[i + 17] / 15,
        win = b[i + 18] / 15;
      if (!o) continue;
      const glass = m.glass && win > 0;
      const porch = !m.glass && !m.emitter && !m.plant && block >= 0.6 && o > 0.2;
      if (!glass && !porch && !m.emitter) continue;
      const nx = Math.sign(b.readInt8(i + 12)),
        nz = Math.sign(b.readInt8(i + 14)),
        ny = b.readInt8(i + 13);
      const x1 = ox + b.readInt16LE(i) / 256,
        x2 = ox + b.readInt16LE(i + 56) / 256;
      const z1 = oz + b.readInt16LE(i + 4) / 256,
        z2 = oz + b.readInt16LE(i + 60) / 256;
      const y1 = oy + b.readInt16LE(i + 2) / 256,
        y2 = oy + b.readInt16LE(i + 58) / 256;
      if (m.emitter) {
        // The mesh also contains switched-off bulbs with zero block light.
        if (!block) continue;
        // Move just inside the source block. Adjacent faces and entries
        // in the lamp inventory must never create multiple point lights.
        const key = cell(
          (x1 + x2) / 2 - nx * 0.02,
          (y1 + y2) / 2 - Math.sign(ny) * 0.02,
          (z1 + z2) / 2 - nz * 0.02,
        );
        emitters.set(key, Math.max(o, emitters.get(key) || 0));
        continue;
      }
      if (ny !== 0 || Math.abs(nx) + Math.abs(nz) !== 1 || (porch && (y1 + y2) / 2 >= -49))
        continue;
      const group = b.readUInt16LE(i + 26);
      const width = Math.hypot(x2 - x1, z2 - z1),
        height = Math.abs(y2 - y1);
      if (width < 0.19 || height < 0.25) continue;
      const n = Math.ceil(width),
        r = Math.ceil(height);
      for (let a = 0; a < n; a++)
        for (let t = 0; t < r; t++) {
          const X = x1 + ((x2 - x1) * (a + 0.5)) / n,
            Z = z1 + ((z2 - z1) * (a + 0.5)) / n,
            Y = y1 + ((y2 - y1) * (t + 0.5)) / r;
          let dx = 0.28;
          // Recessed window: project its exit onto the first visible exterior
          // surface within the balcony depth. Reject inward-facing surfaces.
          while (dx <= 4.3 && roof[index(X + nx * dx, Z + nz * dx)] > Y + 0.2) dx += 0.5;
          if (dx > 4.3) continue;
          const sx = X + nx * dx,
            sz = Z + nz * dx,
            key = cell(sx, Y, sz) + ',' + nx + ',' + nz;
          const power =
            ((width * height) / (n * r)) *
            (0.35 + 0.65 * o) *
            (0.55 + 0.45 * Math.exp(-dx / 3));
          const base = power * (porch ? block ** 2 * 1.45 : win * 1.58 * mood(X, Z));
          const source = {
            x: sx,
            y: Y,
            z: sz,
            nx,
            nz,
            n: base * (porch ? 1 : looks.night.awake[group]),
            d: base * (porch ? 0.62 : looks.dusk.awake[group] * 0.75),
            r: base * (porch ? 0.71 : looks.rain.awake[group] * 0.82),
            kind: porch ? 'porch' : 'window',
          };
          const map = porch ? porches : windows;
          if (source.n > 0 || source.d > 0 || source.r > 0)
            if (!map.has(key) || map.get(key).n < source.n) map.set(key, source);
        }
    }
  }
  const list = [...windows.values(), ...porches.values()];
  const counts = {
    windows: windows.size,
    porches: porches.size,
    lamps: lamps.length,
    spots: 0,
    lampExits: 0,
    exposedEmitters: 0,
  };
  const known = new Set();
  for (const {
    at: [x, y, z],
    level,
  } of lamps) {
    const key = cell(x, y, z);
    if (known.has(key) || !level) continue;
    known.add(key);
    const open = emitters.get(key) || 0;
    const n = (level / 15) ** 2 * (3.3 + 4.7 * open);
    if (roof[index(x, z)] <= y + 0.55) {
      list.push({
        x,
        y: y + 0.48,
        z,
        nx: 0,
        nz: 0,
        n,
        d: n * 0.68,
        r: n * 0.76,
        kind: 'lamp',
      });
      counts.spots++;
      continue;
    }
    if (!open) continue;
    // A covered lamp must have a nearby exit.
    for (const [nx, nz] of directions) {
      let dx = 0.75;
      while (dx <= 3.8 && roof[index(x + nx * dx, z + nz * dx)] > y + 0.28) dx += 0.5;
      if (dx > 3.8) continue;
      const p = n * 0.68 * Math.exp(-dx / 4);
      list.push({
        x: x + nx * dx,
        y,
        z: z + nz * dx,
        nx,
        nz,
        n: p,
        d: p * 0.68,
        r: p * 0.76,
        kind: 'exit',
      });
      counts.lampExits++;
    }
  }
  // Only exposed mesh emitters can supplement the recorded lamp list.
  for (const [key, open] of emitters) {
    if (known.has(key)) continue;
    const [x, y, z] = key.split(',').map((v) => Number(v) + 0.5);
    if (roof[index(x, z)] > y + 0.55) continue;
    const n = 3.3 + 4.7 * open;
    list.push({
      x,
      y: y + 0.48,
      z,
      nx: 0,
      nz: 0,
      n,
      d: n * 0.68,
      r: n * 0.76,
      kind: 'emitter',
    });
    counts.exposedEmitters++;
  }
  counts.activeWindows = {};
  for (const [sky, channel] of [
    ['dusk', 'd'],
    ['night', 'n'],
    ['rain', 'r'],
  ]) {
    let active = 0;
    for (const pane of windows.values()) if (pane[channel] > 0) active++;
    counts.activeWindows[sky] = active;
  }
  return { list, counts };
}

function bake(groups, table, lamps, height, looks) {
  const { left, top, w, h, solid: roof, depth: surface } = height;
  const { list, counts } = sources(groups, table, lamps, height, looks);
  const size = w * h;
  const night = new Float32Array(size),
    dusk = new Float32Array(size),
    rain = new Float32Array(size);
  const hot = new Float32Array(size),
    gold = new Float32Array(size),
    wet = new Float32Array(size);
  const lowestSource = new Float32Array(size).fill(Infinity);
  counts.blockedRoof = counts.blockedPath = counts.accepted = 0;
  for (const { x, y, z, nx, nz, n, d, r: overcast, kind } of list) {
    const wall = nx || nz,
      spot = kind === 'lamp' || kind === 'emitter';
    const sx = (x - left) * 2,
      sz = (z - top) * 2;
    const radius = spot ? 18 : reach;
    for (
      let j = Math.max(0, Math.floor(sz - radius * 2));
      j < Math.min(h, sz + radius * 2);
      j++
    ) {
      const dz = (j + 0.5 - sz) * 0.5;
      for (
        let i = Math.max(0, Math.floor(sx - radius * 2));
        i < Math.min(w, sx + radius * 2);
        i++
      ) {
        const dx = (i + 0.5 - sx) * 0.5;
        const r2 = dx * dx + dz * dz,
          ahead = dx * nx + dz * nz;
        if (r2 >= radius * radius || (wall && ahead < -0.12)) continue;
        const p = j * w + i,
          to = surface[p];
        if (to < -65) continue;
        if (to > y + 0.35) {
          counts.blockedRoof++;
          continue;
        }
        const diff = Math.max(0, y - to),
          dist = Math.sqrt(r2);
        // Near occlusion and occlusion by an intervening higher roof.
        const steps = Math.ceil(dist * 1.6);
        let clear = true;
        for (let step = 1; step < steps; step++) {
          const t = step / steps;
          const q = Math.floor(sz + dz * t * 2) * w + Math.floor(sx + dx * t * 2);
          if (roof[q] > y - diff * t + 0.55) {
            clear = false;
            break;
          }
        }
        if (!clear) {
          counts.blockedPath++;
          continue;
        }
        const r = spot ? 5.8 : 4.5;
        const soft =
          (1 - dist / radius) ** (spot ? 1.85 : 2.4) *
          (wall ? 0.35 + 0.65 * clamp(ahead / Math.max(0.7, dist)) : 1);
        const val = (soft * Math.exp(-diff / (spot ? 15 : fade))) / (1 + r2 / (r * r));
        const high = to > roof[p] + 0.5 ? 0.49 : 1;
        lowestSource[p] = Math.min(lowestSource[p], y);
        night[p] += n * val * high;
        dusk[p] += d * val * high;
        rain[p] += overcast * val * high;
        if (dist < 1.5) {
          const core = Math.exp(-diff / 11 - r2 * (spot ? 1.2 : 1.8)) * high;
          hot[p] = Math.max(hot[p], Math.min(1, n * 0.45) * core);
          gold[p] = Math.max(gold[p], Math.min(1, d * 0.45) * core);
          wet[p] = Math.max(wet[p], Math.min(1, overcast * 0.45) * core);
        }
        counts.accepted++;
      }
    }
  }
  // Reject taps across roof edges, including lower lights that could
  // otherwise leak through bilinear interpolation onto a higher roof.
  const result = { night: 0, dusk: 0, rain: 0, hot: 0, gold: 0, wet: 0 };
  function fetch(s) {
    const u = (s.x - left) * 2 - 0.5,
      v = (s.z - top) * 2 - 0.5,
      i = u | 0,
      j = v | 0,
      a = u - i,
      b = v - j;
    let nightLux = 0,
      duskLux = 0,
      rainLux = 0,
      near = 0,
      evening = 0,
      cloudy = 0,
      total = 0;
    for (let k = 0; k < 4; k++) {
      const p = (j + (k >> 1)) * w + i + (k & 1);
      if (Math.abs(s.y - surface[p]) > 0.75 || s.y > lowestSource[p] + 0.35) continue;
      const weight = (k & 1 ? a : 1 - a) * (k & 2 ? b : 1 - b);
      nightLux += night[p] * weight;
      duskLux += dusk[p] * weight;
      rainLux += rain[p] * weight;
      near += hot[p] * weight;
      evening += gold[p] * weight;
      cloudy += wet[p] * weight;
      total += weight;
    }
    const inv = total > 0.01 ? 1 / total : 0;
    result.night = nightLux * inv;
    result.dusk = duskLux * inv;
    result.rain = rainLux * inv;
    result.hot = near * inv;
    result.gold = evening * inv;
    result.wet = cloudy * inv;
    return result;
  }
  return { counts, fetch };
}
module.exports = { bake, sources, mood };
