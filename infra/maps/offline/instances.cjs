const TINTS = [
  16777215, 7842607, 9551193, 8431445, 6396257, 4128768, 4159204, 9485153,
];
const MAT = new Map();
const AXES = [
  [0, 2, 1],
  [1, 0, 2],
  [2, 0, 1],
]; // 法线轴 → 面内 U、V 轴（和 model.ts 一致）
const SHIFT = [16, 640, 16]; // 让坐标不为负
const AO = { 63: 0, 127: 1, 191: 2, 255: 3 };
function split(p) {
  const { verts } = p,
    dv = new DataView(verts.buffer, verts.byteOffset),
    S = (i, o) => dv.getInt16(i * 28 + o, true),
    B = (i, o) => verts[i * 28 + o],
    recs = [],
    rest = [];
  next: for (let q = 0; q < verts.length / 28; q += 4) {
    const ids = [q, q + 1, q + 2, q + 3],
      a = ids[0],
      bad = () => rest.push(q);

    const n = [12, 13, 14].map((o) => (B(a, o) << 24) >> 24),
      axis = n.findIndex((v) => Math.abs(v) >= 127);
    if (axis < 0) {
      bad();
      continue;
    }
    const [U, V] = AXES[axis].slice(1),
      dir = axis * 2 + (n[axis] > 0 ? 1 : 0),
      pos = ids.map((i) => [S(i, 0), S(i, 2), S(i, 4)]);
    const lo = [0, 1, 2].map((k) => Math.min(...pos.map((v) => v[k]))),
      hi = [0, 1, 2].map((k) => Math.max(...pos.map((v) => v[k])));
    if (
      lo[axis] !== hi[axis] ||
      hi[U] === lo[U] ||
      hi[V] === lo[V] ||
      [...lo, ...hi].some((v) => v % 16)
    ) {
      bad();
      continue;
    }
    const corner = [-1, -1, -1, -1];
    ids.forEach((i, k) => {
      const u = pos[k][U] === hi[U] ? 1 : pos[k][U] === lo[U] ? 0 : 9,
        v = pos[k][V] === hi[V] ? 1 : pos[k][V] === lo[V] ? 0 : 9;
      if (u + v < 9) corner[u + v * 2] = i;
    });
    if (
      corner.includes(-1) ||
      ids.some((i) =>
        [12, 13, 14, 16, 17, 18, 20, 21, 22, 24, 25, 26, 27].some(
          (o) => B(i, o) !== B(a, o),
        ),
      )
    ) {
      bad();
      continue;
    }
    const t = corner.map((i) => [S(i, 8), S(i, 10)]),
      du = [t[1][0] - t[0][0], t[1][1] - t[0][1]],
      dv2 = [t[2][0] - t[0][0], t[2][1] - t[0][1]],
      w = (hi[U] - lo[U]) / 16,
      h = (hi[V] - lo[V]) / 16,
      swap = du[0] === 0 ? 1 : 0;
    // 贴图边长必须等于几何边长
    const along = du[swap],
      across = dv2[1 - swap];
    if (
      du[1 - swap] ||
      dv2[swap] ||
      Math.abs(along) !== w * 32 ||
      Math.abs(across) !== h * 32 ||
      t[3][0] !== t[1][0] + dv2[0] ||
      t[3][1] !== t[1][1] + dv2[1] ||
      t[0].some((v) => v % 32)
    ) {
      bad();
      continue;
    }
    const tint = TINTS.indexOf((B(a, 20) << 16) | (B(a, 21) << 8) | B(a, 22)),
      ao = corner.map((i) => AO[B(i, 19)]);
    if (tint < 0 || ao.includes(undefined)) {
      bad();
      continue;
    }
    const c = lo.map((v, k) => v / 16 + SHIFT[k]),
      id = MAT.get(dv.getUint16(a * 28 + 24, true)),
      win = dv.getUint16(a * 28 + 26, true);
    if (
      c.some((v, k) => v < 0 || v >= [1024, 2048, 1024][k]) ||
      w > 1024 ||
      h > 1024 ||
      id === undefined ||
      id > 511 ||
      win > 63
    ) {
      bad();
      continue;
    }
    const start = corner.indexOf(a),
      diag = start === 1 || start === 2 ? 1 : 0;
    const flags = B(a, 23) !== 5;
    const phase = t[start].map((u) => Math.floor(u / 512));
    if (
      phase.some((q) => q < 0 || q > 1) ||
      n[axis] !== (dir & 1 ? 127 : -128) ||
      n.some((v, k) => k !== axis && v !== 0)
    ) {
      bad();
      continue;
    }
    const sun = corner.map((i) => B(i, 6));
    const light =
      (sun[0] << 14) | (sun[1] << 18) | (sun[2] << 22) | (sun[3] << 26);
    const uvFlags = (phase[0] << 29) | (phase[1] << 30) | ((start >> 1) << 31);
    const forward = corner.indexOf(ids[1]) === (start ^ 1);
    if (
      corner.indexOf(ids[2]) !== (start ^ 3) ||
      corner.indexOf(ids[3]) !== (start ^ (forward ? 2 : 1))
    ) {
      bad();
      continue;
    }
    const rot = +forward << 30;
    recs.push([
      (c[0] | (c[1] << 10) | (c[2] << 21)) >>> 0,
      ((w - 1) |
        ((h - 1) << 10) |
        (dir << 20) |
        ((swap | ((along < 0) << 1) | ((across < 0) << 2)) << 23) |
        (B(a, 16) << 26) |
        rot) >>>
        0,
      (id |
        (B(a, 17) << 9) |
        (B(a, 18) << 13) |
        (((t[0][0] / 32) & 15) << 17) |
        (((t[0][1] / 32) & 15) << 21) |
        (tint << 25) |
        uvFlags) >>>
        0,
      (ao[0] |
        (ao[1] << 2) |
        (ao[2] << 4) |
        (ao[3] << 6) |
        (win << 8) |
        light |
        (+flags << 30) |
        (diag << 31)) >>>
        0,
      dir,
      q,
    ]);
  }
  return { recs, rest };
}
/** 按朝向、材质、平面、位置排好：背对镜头的整段不画，压缩也更小 */
const order = (recs) =>
  recs.sort(
    (a, b) =>
      a[4] - b[4] ||
      (a[2] & 511) - (b[2] & 511) ||
      ((a[0] >>> 10) & 2047) - ((b[0] >>> 10) & 2047) ||
      a[0] - b[0] ||
      a[1] - b[1],
  );

const ids = require('./ids.json');
ids.forEach((v, i) => MAT.set(v, i));
function decode(words, buf, at = 0) {
  const [a, b, c, d] = words,
    dir = (b >>> 20) & 7,
    axis = dir >> 1,
    [, U, V] = AXES[axis];
  const lo = [
    (a & 1023) - 16,
    ((a >>> 10) & 2047) - 640,
    ((a >>> 21) & 1023) - 16,
  ];
  const w = (b & 1023) + 1,
    h = ((b >>> 10) & 1023) + 1;
  let u0 = ((c >>> 17) & 15) + ((c >>> 29) & 1) * 16,
    v0 = ((c >>> 21) & 15) + ((c >>> 30) & 1) * 16;
  const start = ((c >>> 31) * 3) ^ (d >>> 31),
    step = (b >>> 30) & 1 ? 1 : 2;
  const rgb = TINTS[(c >>> 25) & 15],
    swap = (b >>> 23) & 1,
    du = b & (1 << 24) ? -1 : 1,
    dv = b & (1 << 25) ? -1 : 1;
  const offU = du * w * (start & 1),
    offV = dv * h * (start >> 1);
  u0 -= Math.floor(((u0 & 15) + (swap ? offV : offU)) / 16) * 16;
  v0 -= Math.floor(((v0 & 15) + (swap ? offU : offV)) / 16) * 16;
  for (let j = 0; j < 4; j++) {
    const k = start ^ [0, step, 3, step ^ 3][j],
      i = at + j * 28,
      x = k & 1,
      y = k >> 1;
    for (let l = 0; l < 3; l++) {
      buf.writeInt16LE(
        (lo[l] + (l === U ? w * x : l === V ? h * y : 0)) * 16,
        i + l * 2,
      );
      buf[i + 12 + l] = axis === l ? (dir & 1 ? 127 : 128) : 0;
    }
    buf[i + 6] = (d >>> (14 + 4 * k)) & 15;
    buf.writeInt16LE((u0 + (swap ? dv * h * y : du * w * x)) * 32, i + 8);
    buf.writeInt16LE((v0 + (swap ? du * w * x : dv * h * y)) * 32, i + 10);
    buf[i + 16] = (b >>> 26) & 15;
    buf[i + 17] = (c >>> 9) & 15;
    buf[i + 18] = (c >>> 13) & 15;
    buf[i + 19] = ((d >>> (2 * k)) & 3) * 64 + 63;
    buf[i + 20] = rgb >>> 16;
    buf[i + 21] = rgb >>> 8;
    buf[i + 22] = rgb;
    let u = (2 * x - 1) * du,
      v = (2 * y - 1) * dv;
    buf[i + 23] =
      d & (1 << 30) ? ((swap ? v : u) + 1) | (((swap ? u : v) + 1) << 2) : 5;
    buf.writeUInt16LE(ids[c & 511], i + 24);
    buf[i + 26] = (d >>> 8) & 63;
  }
}
module.exports = { split, order, decode, ids, TINTS, MAT };
