const { readTile, files, assert, textures } = require('./base.cjs');
const {
  zone,
  sample,
  buildings,
  origin,
  width,
  height,
} = require('./area.cjs');
const { name, group } = require('./texture.cjs');
const { Batch } = require('./glb.cjs');
const S = 34,
  L = S * S,
  H = 104,
  N = L * H,
  dirs = [1, -1, L, -L, S, -S];
const key = (x, y, z) => (y + 66) * L + (z + 1) * S + x + 1;
const {
  grid,
  index,
  create,
  keep,
  dirs: steps,
  OPEN,
  SHALLOW,
  GLASS,
  SOLID,
  PARTIAL,
} = require('./shell.cjs');
const counters = () => ({
  input: 0,
  removed: 0,
  merged: 0,
  exposed: 0,
  pad: 0,
  glass: 0,
  lit: 0,
});
function state() {
  return {
    cells: create(),
    walls: new Uint8Array(width * height * 128),
    used: new Set(),
    lamps: new Map(),
    windows: new Map(),
    top: new Int16Array(width * height).fill(-128),
    deck: new Map(),
    bridge: [],
    stats: {
      ...counters(),
      zones: Array.from({ length: 6 }, counters),
      buildings: buildings.map(counters),
    },
  };
}
function tile(f, s, mini, output, scan = false) {
  const zones = new Uint8Array(1024);
  for (let i = 0; i < 1024; i++) {
    const x = f.x + (i % 32),
      z = f.z + (i >> 5);
    if (scan || !mini || sample(x, z)) zones[i] = zone(x, z);
  }
  if (!zones.some(Boolean)) return;
  const d = readTile(f.file),
    {
      position: P,
      normal: A,
      color: C,
      sunlight: U,
      ao: O,
      blocklight: B,
      uv: T,
    } = d;
  const count = P.length / 18;
  assert(Number.isInteger(count));
  const cell = new Int32Array(count),
    side = new Int8Array(count).fill(-1),
    unit = new Uint8Array(count),
    area = new Uint8Array(count),
    deck = new Map();
  const boxes = buildings.filter(
    (b) =>
      b.box[0] < f.x + 32 &&
      b.box[1] > f.x &&
      b.box[2] < f.z + 32 &&
      b.box[3] > f.z,
  );
  for (let g of d.groups) {
    assert.equal(g.count % 6, 0);
    const id = g.material,
      mat = name(id),
      glass = mat.includes('glass'),
      lamp =
        /^(sea_lantern|lantern|soul_lantern|glowstone|shroomlight|torch|end_rod|[a-z]+_froglight_(side|top))$/.test(
          mat,
        );
    const opaque =
      group(id) === 0 &&
      !/door|trapdoor|slab|vine|rail|flower|grate|fence|pane|sign|scaffold|chain/.test(
        mat,
      );
    for (let v = g.start; v < g.start + g.count; v += 6) {
      const i = v * 3,
        j = v / 6;
      let x = Math.floor((P[i] + P[i + 6]) * 0.5 - A[i] / 6400),
        y = Math.floor((P[i + 1] + P[i + 7]) * 0.5 - A[i + 1] / 6400),
        z = Math.floor((P[i + 2] + P[i + 8]) * 0.5 - A[i + 2] / 6400);
      x = Math.max(0, Math.min(31, x));
      z = Math.max(0, Math.min(31, z));
      const a = zones[x + 32 * z];
      if (!a) continue;
      assert(y >= -65 && y < 37);
      const k = key(x, y, z),
        X = x + f.x,
        Z = z + f.z,
        h = grid(X, Z);
      area[j] = a;
      cell[j] = k;
      const axis =
        Math.abs(A[i]) >= 127
          ? 0
          : Math.abs(A[i + 1]) >= 127
            ? 1
            : Math.abs(A[i + 2]) >= 127
              ? 2
              : -1;
      const dir = axis < 0 ? -1 : axis * 2 + +(A[i + axis] < 0);
      side[j] = dir;
      if (dir === 2 && y > s.top[h]) s.top[h] = y;
      if (
        X >= 403 &&
        X <= 482 &&
        Z >= -645 &&
        Z <= -590 &&
        dir === 2 &&
        y >= -60
      )
        deck.set(X + ',' + Z, mat);
      const l = lamp
        ? 15
        : Math.max(B[v], B[v + 1], B[v + 2], B[v + 3], B[v + 4], B[v + 5]);

      if (scan && lamp)
        s.lamps.set(index(X, y, Z), {
          at: [X + 0.5, y + 0.5, Z + 0.5],
          level: l,
          type: mat,
        });
      if (scan) {
        const idx = h * 128 + y + 66;
        if (
          dir === 2 &&
          y <= -50 &&
          y >= -63 &&
          !/leaves|door|lantern|grass_side|torch|chain|iron_bars|glass/.test(
            mat,
          )
        )
          s.ground[h] = Math.max(s.ground[h], Math.round(P[i + 1]) + 66);
        if (l) s.field[idx] = Math.max(s.field[idx], l);
        if (glass) s.cells[idx] = GLASS;
        if (glass && !s.windows.has(idx))
          s.windows.set(idx, {
            id: s.windows.size + 1,
            at: [X + 0.5, y + 0.5, Z + 0.5],
            level: 0,
          });
      }
      const door = /^(iron|dark_oak)_door/.test(mat);
      if ((!opaque && !door) || dir < 0) continue;
      // A sealed barrier must be exactly a unit block quad, never a pane or partial face.
      let valid = true;
      for (let c = 0; c < 3; c++) {
        const q = P[i + c],
          r = P[i + 3 + c],
          u = P[i + 6 + c],
          w = P[i + 15 + c];
        if (
          (c !== axis &&
            (!Number.isInteger(q) ||
              !Number.isInteger(r) ||
              !Number.isInteger(u) ||
              !Number.isInteger(w))) ||
          q + u !== r + w ||
          Math.abs(q - u) !== +(axis !== c) ||
          Math.abs(q - r) + Math.abs(r - u) !== +(axis !== c) ||
          q !== P[i + 9 + c] ||
          u !== P[i + 12 + c]
        )
          valid = false;
      }
      if (
        valid &&
        Math.abs(P[i] - P[i + 3]) +
          Math.abs(P[i + 1] - P[i + 4]) +
          Math.abs(P[i + 2] - P[i + 5]) ===
          1
      ) {
        if (scan && Number.isInteger(P[i + axis])) {
          const a0 = index(X, y, Z);
          s.walls[a0] |= 1 << dir;
          s.walls[a0 + steps[dir]] |= 1 << (dir ^ 1);
        }
        if (door) continue;
        if (!Number.isInteger(P[i + axis])) {
          if (scan && s.cells[index(X, y, Z)] !== GLASS)
            s.cells[index(X, y, Z)] = PARTIAL;
          continue;
        }
        unit[j] = 1;
        if (scan && s.cells[index(X, y, Z)] === 0)
          s.cells[index(X, y, Z)] = SOLID;
      } else if (!door && scan && s.cells[index(X, y, Z)] !== GLASS)
        s.cells[index(X, y, Z)] = PARTIAL;
    }
  }
  for (const [k, v] of deck) s.deck.set(k, v);
  if (scan) return;
  const batches = new Map(),
    greedy = new Map();
  function batch(a, b) {
    const key = a * 4 + b;
    if (!batches.has(key)) batches.set(key, new Batch([f.x, -32, f.z]));
    return batches.get(key);
  }
  for (let g of d.groups) {
    const id = g.material,
      mat = name(id),
      glass = mat.includes('glass'),
      b = group(id),
      eligible = !b && !glass && !textures[id].animation;
    for (let v = g.start; v < g.start + g.count; v += 6) {
      const j = v / 6,
        a = area[j];
      if (!a) continue;
      const i = 3 * v,
        k = cell[j],
        dir = side[j],
        x = (k % S) - 1 + f.x,
        z = Math.floor((k % L) / S) - 1 + f.z,
        y = Math.floor(k / L) - 66;
      const idx = index(x, y, z),
        visible =
          s.raw || glass || mat === 'bedrock' ? 1 : keep(s.cells, idx, dir);
      const byZone = s.stats.zones[a];
      let building = 0;
      for (let q = 0; q < boxes.length; q++) {
        const b = boxes[q],
          [l, r, n, t] = b.box;
        if (x >= l && x < r && z >= n && z < t) {
          building = b.no;
          break;
        }
      }
      const byBuilding = building ? s.stats.buildings[building - 1] : null;
      s.stats.input += 2;
      byZone.input += 2;
      if (byBuilding) byBuilding.input += 2;
      if (!visible) {
        s.stats.removed += 2;
        byZone.removed += 2;
        if (byBuilding) byBuilding.removed += 2;
        continue;
      }
      if (visible === 1) {
        s.stats.exposed += 2;
        byZone.exposed += 2;
        if (byBuilding) byBuilding.exposed += 2;
      } else {
        s.stats.pad += 2;
        byZone.pad += 2;
        if (byBuilding) byBuilding.pad += 2;
      }
      let win = 0,
        lum = 0;
      if (glass) {
        const w = s.windows.get(idx);
        w.active = true;
        win = building && building !== 12 ? building : 32 + a;
        lum = w.level;
        s.stats.glass += 2;
        byZone.glass += 2;
      }
      if (B[v] > 0) {
        s.stats.lit += 2;
        byZone.lit += 2;
      }
      s.used.add(id);
      let merge = eligible && unit[j];
      const u = 2 * v,
        du = T[u + 2] - T[u],
        dv = T[u + 3] - T[u + 1],
        eu = T[u + 10] - T[u],
        ev = T[u + 11] - T[u + 1];
      if (merge) {
        if (
          Math.abs(du) + Math.abs(dv) !== 1 ||
          Math.abs(eu) + Math.abs(ev) !== 1 ||
          Math.abs(du * ev - dv * eu) !== 1 ||
          T[u + 4] !== T[u] + du + eu ||
          T[u + 5] !== T[u + 1] + dv + ev ||
          T[u + 6] !== T[u] ||
          T[u + 7] !== T[u + 1] ||
          T[u + 8] !== T[u + 4] ||
          T[u + 9] !== T[u + 5]
        )
          merge = false;
        for (let h = 1; h < 6 && merge; h++) {
          if (
            ![0, 1].includes(T[u + h * 2]) ||
            ![0, 1].includes(T[u + h * 2 + 1]) ||
            O[v + h] !== O[v] ||
            U[v + h] !== U[v] ||
            B[v + h] !== B[v]
          )
            merge = false;
          for (let c = 0; c < 3; c++)
            if (C[i + c] !== C[i + h * 3 + c] || A[i + c] !== A[i + h * 3 + c])
              merge = false;
        }
      }
      if (merge) {
        const e = [P[i + 3] - P[i], P[i + 4] - P[i + 1], P[i + 5] - P[i + 2]],
          h = [P[i + 15] - P[i], P[i + 16] - P[i + 1], P[i + 17] - P[i + 2]];
        const sig = [
          a,
          id,
          dir,
          P[i + (dir >> 1)],
          ...e,
          ...h,
          U[v],
          B[v],
          O[v],
          C[i],
          C[i + 1],
          C[i + 2],
          T[u],
          T[u + 1],
          du,
          dv,
          eu,
          ev,
        ].join();
        let m = greedy.get(sig);
        if (!m) {
          m = {
            a,
            id,
            dx: e[0] + e[1] * L + e[2] * S,
            dy: h[0] + h[1] * L + h[2] * S,
            e,
            h,
            du,
            dv,
            eu,
            ev,
            cells: new Map(),
          };
          greedy.set(sig, m);
        }
        if (!m.cells.has(k)) {
          m.cells.set(k, v);
          continue;
        }
      }
      const out = batch(a, b),
        start = out.n,
        corner =
          unit[j] &&
          eligible &&
          Math.abs(du * ev - dv * eu) === 1 &&
          Math.abs(du) + Math.abs(dv) + Math.abs(eu) + Math.abs(ev) === 2;
      for (let q = 0; q < 6; q++) {
        const l = i + 3 * q,
          t = u + 2 * q,
          h = v + q;
        const ref = q === 3 ? 0 : q === 4 ? 2 : -1;
        if (
          ref >= 0 &&
          P[l] === P[i + ref * 3] &&
          P[l + 1] === P[i + ref * 3 + 1] &&
          P[l + 2] === P[i + ref * 3 + 2] &&
          T[t] === T[u + 2 * ref] &&
          T[t + 1] === T[u + 2 * ref + 1] &&
          U[h] === U[v + ref] &&
          B[h] === B[v + ref] &&
          O[h] === O[v + ref] &&
          [0, 1, 2].every(
            (c) =>
              A[l + c] === A[i + ref * 3 + c] &&
              C[l + c] === C[i + ref * 3 + c],
          )
        ) {
          out.index(start + ref);
          continue;
        }
        out.index(out.n);
        out.push(
          P[l] + f.x,
          P[l + 1],
          P[l + 2] + f.z,
          T[t],
          T[t + 1],
          A[l],
          A[l + 1],
          A[l + 2],
          id,
          U[h],
          B[h],
          O[h],
          C[l],
          C[l + 1],
          C[l + 2],
          lum,
          win,
          corner ? Math.sign(T[t] - (T[u] + T[u + 4]) / 2) : 0,
          corner ? Math.sign(T[t + 1] - (T[u + 1] + T[u + 5]) / 2) : 0,
        );
      }
    }
  }
  for (const {
    a,
    id,
    dx,
    dy,
    e,
    h,
    du,
    dv,
    eu,
    ev,
    cells,
  } of greedy.values()) {
    const out = batch(a, 0);
    while (cells.size) {
      let k = cells.keys().next().value;
      while (cells.has(k - dy)) k -= dy;
      while (cells.has(k - dx)) k -= dx;
      let w = 1,
        r = 1;
      while (cells.has(k + w * dx)) w++;
      loop: for (; ; r++) {
        for (let t = 0; t < w; t++)
          if (!cells.has(k + r * dy + t * dx)) break loop;
      }
      const v = cells.get(k),
        i = 3 * v,
        u = v * 2,
        start = out.n;
      for (let m = 0; m < r; m++)
        for (let n = 0; n < w; n++) cells.delete(k + m * dy + n * dx);
      s.stats.merged += 2 * (w * r - 1);
      s.stats.zones[a].merged += 2 * (w * r - 1);
      for (let [l, t] of [
        [0, 0],
        [w, 0],
        [w, r],
        [0, r],
      ]) {
        out.push(
          P[i] + f.x + e[0] * l + h[0] * t,
          P[i + 1] + e[1] * l + h[1] * t,
          P[i + 2] + f.z + e[2] * l + h[2] * t,
          T[u] + du * l + eu * t,
          T[u + 1] + dv * l + ev * t,
          A[i],
          A[i + 1],
          A[i + 2],
          id,
          U[v],
          B[v],
          O[v],
          C[i],
          C[i + 1],
          C[i + 2],
          0,
          0,
          Math.sign((l - w / 2) * du + (t - r / 2) * eu),
          Math.sign((l - w / 2) * dv + (t - r / 2) * ev),
        );
      }
      for (let n of [0, 1, 2, 0, 2, 3]) out.index(start + n);
    }
  }
  for (let a = 1; a <= 5; a++) {
    const parts = [0, 1, 2, 3].map((b) => batches.get(4 * a + b));
    if (parts.some(Boolean)) output(a, parts, f);
  }
}
module.exports = { tile, state, grid };
