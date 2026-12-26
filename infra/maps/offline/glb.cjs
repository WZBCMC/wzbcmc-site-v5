// Internal staging vertices. Final records are encoded by ci.cjs.
const stride = 28, scale = 256, uvScale = 512;
const snap = (x, k) => Math.round(x * scale) - k * scale;
class Batch {
  constructor(origin) {
    this.origin = origin;
    this.v = Buffer.alloc(stride * 4096);
    this.idx = new Uint32Array(8192);
    this.n = this.m = this.maxError = this.uvError = 0;
    this.min = [Infinity, Infinity, Infinity];
    this.max = this.min.map((v) => -v);
  }
  push(
    x,
    y,
    z,
    u,
    v,
    nx,
    ny,
    nz,
    id,
    sky,
    light,
    ao,
    r,
    g,
    b,
    lum,
    win,
    cx,
    cy,
  ) {
    if (this.n * stride >= this.v.length)
      this.v = Buffer.concat([this.v, Buffer.alloc(this.v.length)]);
    const i = this.n++ * stride,
      d = this.v,
      o = this.origin;
    const X = snap(x, o[0]),
      Y = snap(y, o[1]),
      Z = snap(z, o[2]),
      U = Math.round(u * uvScale),
      V = Math.round(v * uvScale);
    d.writeInt16LE(X, i);
    d.writeInt16LE(Y, i + 2);
    d.writeInt16LE(Z, i + 4);
    d.writeInt16LE(U, i + 8);
    d.writeInt16LE(V, i + 10);
    d[i + 12] = nx;
    d[i + 13] = ny;
    d[i + 14] = nz;
    d[i + 16] = sky;
    d[i + 17] = light;
    d[i + 18] = lum;
    d[i + 19] = ao;
    d[i + 20] = r;
    d[i + 21] = g;
    d[i + 22] = b;
    d[i + 23] = (cx + 1) | ((cy + 1) << 2);
    d.writeUInt16LE(id, i + 24);
    d.writeUInt16LE(win, i + 26);
    const a = X / scale + o[0],
      h = Y / scale + o[1],
      c = Z / scale + o[2];
    this.maxError = Math.max(
      this.maxError,
      (a - x) ** 2 + (h - y) ** 2 + (c - z) ** 2,
    );
    this.uvError = Math.max(
      this.uvError,
      Math.abs(U / uvScale - u),
      Math.abs(V / uvScale - v),
    );
    for (let k = 0; k < 3; k++) {
      const f = d.readInt16LE(i + 2 * k) / scale + o[k];
      if (f < this.min[k]) this.min[k] = f;
      if (f > this.max[k]) this.max[k] = f;
    }
  }
  index(i) {
    if (this.m === this.idx.length) {
      const a = new Uint32Array(this.m * 2);
      a.set(this.idx);
      this.idx = a;
    }
    this.idx[this.m++] = i;
  }
}
module.exports = { Batch, scale, uvScale, snap };
