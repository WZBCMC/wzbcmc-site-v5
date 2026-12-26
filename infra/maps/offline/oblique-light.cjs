'use strict';
const path = require('node:path');
const { skies } = require('./projection.cjs');
const { visibility, ambient } = require('./oblique-shadow.cjs');
const { mood } = require('./oblique-spill.cjs');
const { lights } = require(
  path.join(
    process.env.SITE || path.resolve(__dirname, '../../..'),
    'apps/web/src/lib/map/light.ts',
  ),
);
const clamp = (n) => Math.min(1, Math.max(0, n));
const mix = (a, b, t) => a + (b - a) * t;
function smooth(value) {
  const t = clamp(value);
  return t * t * (3 - 2 * t);
}
function awake(group, windows) {
  // highp float rounding matters before fract, especially for large groups.
  const f = Math.fround;
  const angle = f(f(group * f(78.233)) + f(4.1));
  const value = f(f(Math.sin(angle)) * f(43758.5453));
  return smooth((windows * 1.05 - (value - Math.floor(value))) / 0.05);
}
function prepare(light) {
  // solid.ts normalizes the uniform after assigning the preset.
  const length = Math.hypot(...light.way);
  return {
    ...light,
    skyName: skies.find((key) => lights[key] === light),
    way: light.way.map((n) => n / length),
    awake: Float64Array.from({ length: 64 }, (_, i) => awake(i, light.windows)),
  };
}
function linear(x) {
  return x * x * (x * 0.305306011 + 0.682171111) + x * 0.012522878;
}

const looks = Object.fromEntries(skies.map((key) => [key, prepare(lights[key])]));
const filmLUT = Float32Array.from({ length: 65536 }, (_, i) => {
  const x = i / 8192;
  return clamp((x * (2.35 * x + 0.03)) / (x * (2.25 * x + 0.55) + 0.12)) ** (1 / 2.2);
});
const film = (x) => filmLUT[Math.min(65535, (x * 8192 + 0.5) | 0)];
const blueSky = [0.21, 0.46, 0.88];
const daySky = [0.326, 0.408, 0.63],
  daySun = [2.1, 1.8, 1.515];
const duskSky = [0.297, 0.285, 0.5],
  duskSun = [3.12, 1.51, 0.48];
const moon = [0.155, 0.157, 0.315],
  warm = [1.62, 0.775, 0.205];
const air = [0.003, 0.004, 0.0085],
  blueHour = [0.012, 0.0125, 0.029];
const dir = (m) => {
  const t = 1 / Math.sqrt(1 + m.kx * m.kx + m.kz * m.kz);
  return (s) => Math.max(0, (s.ny - s.nx * m.kx - s.nz * m.kz) * t);
};

// Project the vertical view onto a rough, damp upper face. Cloud cover
// spreads the small remaining sunlight across the sky hemisphere.
function overcast(s, cloud, indirect, baked, lit, roof, block, window, clr) {
  const { x, z, open, ny, mat, water } = s;
  const l = looks.rain;
  const damp = !water && open >= 0.97 && ny >= 0.6 ? l.wet * smooth((ny - 0.6) / 0.35) : 0;
  const pool = damp
    ? 0.55 + 0.45 * Math.sin(x * 0.21 + Math.sin(z * 0.17) * 2) * Math.sin(z * 0.19 + x * 0.05)
    : 0;
  const skim = (1 - clamp(ny)) ** 4;
  const wet =
    damp *
    (0.04 + 0.13 * pool * pool + 0.4 * skim) *
    clamp(cloud) ** 2 *
    (mat.plant ? 0.28 : 1);
  const skyWeight = 1 - Math.exp(-Math.max(0, 2 * ny * ny - 1) * 3.4);
  const on = window * l.awake[s.group];
  const lamp =
    block * 0.15 * roof + 0.86 * (1 - Math.exp(-lit.rain * 0.23 * roof)) + 0.22 * on;
  const glow = (s.emitter ? 0.3 : 0.16 * on) * l.glow + lit.wet * 0.22 * roof;
  for (let k = 0; k < 3; k++) {
    const c = s.rgb[k] * (mat.leaf ? 0.82 : 1);
    const diffuse = mix(l.bounce[k], l.sky[k] + l.sun[k], 0.5 + 0.5 * ny) * indirect * baked;
    const reflection = mix(l.horizon[k], l.zenith[k], skyWeight);
    let rad = c * diffuse * (1 - 0.36 * damp);
    if (wet) rad = mix(rad, 0.92 * reflection, wet);
    if (water) rad = mix(rad * [0.44, 0.94, 0.96][k], reflection, 0.16 + 0.48 * skim);
    clr[k] = film(rad + l.lamp[k] * ((0.6 * c + 0.104) * lamp + glow));
  }
}

function create({ height, day, dusk, spill }) {
  const sky = ambient(height),
    sun = visibility(day),
    gold = visibility(dusk);
  const cosine = dir(day),
    sunset = dir(dusk);
  const rgb = [0, 0, 0],
    duskRGB = [0, 0, 0],
    nightRGB = [0, 0, 0],
    rainRGB = [0, 0, 0];
  function paint(dst, i, clr, alpha, saturation) {
    if (!dst) return;
    const behind = ((1 - alpha) * dst[i + 3]) / 255,
      opacity = alpha + behind;
    const grey = 0.2126 * clr[0] + 0.7152 * clr[1] + 0.0722 * clr[2];
    for (let k = 0; k < 3; k++) {
      const col = clamp(grey + (clr[k] - grey) * saturation);
      dst[i + k] = Math.round((col * 255 * alpha + dst[i + k] * behind) / opacity);
    }
    dst[i + 3] = Math.round(opacity * 255);
  }
  return (s, images, i) => {
    const { x, y, z, ao, open, mat, ny, water } = s;
    const vis = sun(x, y, z, ny),
      v2 = gold(x, y, z, ny);
    const cloud = sky(x, y, z);
    const indirect = cloud * (0.41 + 0.59 * open * open);
    const baked = 0.47 + 0.53 * ao;
    const direct = vis * cosine(s) * (0.77 + 0.23 * cloud);
    const goldDirect = v2 * sunset(s) * (0.78 + 0.22 * cloud);
    const edge = Math.min(1.09, 0.92 + 0.08 * cloud);
    const opacity = water ? 0.76 : s.alpha;
    const shade = water ? 0.052 : 0;
    const leaf = mat.leaf;
    const dayLamp = s.emitter ? 0.14 : 0;
    for (let k = 0; k < 3; k++) {
      const c = s.rgb[k] * (leaf ? 0.82 : 1);
      const lum = (daySky[k] * indirect + daySun[k] * direct) * baked * edge;
      rgb[k] = film(c * lum + dayLamp * warm[k] + shade * blueSky[k] + air[k] * (1 - vis));
    }
    paint(images.day, i, rgb, opacity, 1.045);
    const lit = spill.fetch(s);
    const w = s.glass && s.window > 0 ? s.window * mood(x, z) : 0;
    const block = s.block ** 2.7;
    const lamplight = s.emitter ? 1 : 0;
    const gNight = w * looks.night.awake[s.group],
      gDusk = w * looks.dusk.awake[s.group];
    const roof = 0.035 + 0.965 * Math.exp(-Math.max(0, y + 50) / 12);
    const nspill = 1 - Math.exp(-lit.night * 0.23 * roof);
    const dspill = 1 - Math.exp(-lit.dusk * 0.23 * roof);
    const glow = lamplight * 0.86 + gNight * 0.45 + lit.hot * 0.4 * Math.sqrt(roof);
    const lamp = block * 0.23 * roof + nspill + gNight * 0.3;
    const evening = block * 0.12 * roof + dspill * 0.8 + gDusk * 0.17;
    const flat =
      rgb[0] * rgb[0] * 0.2126 + rgb[1] * rgb[1] * 0.7152 + rgb[2] * rgb[2] * 0.0722;
    for (let k = 0; k < 3; k++) {
      const c = s.rgb[k] * (leaf ? 0.82 : 1);
      const lum = (duskSky[k] * indirect + duskSun[k] * goldDirect) * baked * edge;
      const fire =
        warm[k] *
        ((0.67 * c + 0.112) * evening +
          (0.49 * lamplight + 0.28 * gDusk + lit.gold * 0.19 * roof));
      duskRGB[k] = film(
        c * lum + fire + shade * 0.52 * blueSky[k] + blueHour[k] * (1 - 0.65 * v2),
      );
      const base = rgb[k] ** 2.2 * 0.87 + flat * 0.13;
      const ambient = base * moon[k];
      const local = (0.48 * base + 0.32 * c + 0.091) * lamp + glow;
      const rad = ambient + warm[k] * local;
      nightRGB[k] =
        (rad < 0.68 ? rad : 0.68 + 0.32 * (1 - Math.exp(-3.125 * (rad - 0.68)))) ** (1 / 2.2);
    }
    overcast(s, cloud, indirect, baked, lit, roof, block, w, rainRGB);
    paint(images.dusk, i, duskRGB, opacity, 1.045);
    paint(images.night, i, nightRGB, opacity, 1.04);
    paint(images.rain, i, rainRGB, opacity, 1.02);
  };
}
module.exports = { prepare, awake, linear, looks, create };
