/**
 * 沙盘相机。构建时用它给静态图上的标记定位，浏览器里用它驱动实时沙盘，两边算出来的位置才会一致。
 * 坐标沿用社团 3D 地图：单位是方块，x 向东，y 向上，z 向南。
 */
export type Vec3 = readonly [x: number, y: number, z: number];

export interface Camera {
  /** 镜头对准的点 */
  readonly target: Vec3;
  /** 镜头在目标的哪一侧：0 = 正南（画面上方是北），90 = 正东 */
  readonly az: number;
  /** 俯角：0 = 平视，90 = 正上方 */
  readonly el: number;
  /** 目标那么远的地方，一格等于多少像素 */
  readonly scale: number;
  /** 镜头距离的倒数：越大近大远小越明显，0 是平行投影 */
  readonly depth: number;
  /** 目标落在画布上的位置（像素） */
  readonly x: number;
  readonly y: number;
}

const rad = (deg: number): number => deg * Math.PI / 180;
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** 画面的右、上，以及从目标指向镜头的方向 */
export const axes = (az: number, el: number): { right: Vec3; up: Vec3; back: Vec3 } => {
  const a = rad(az), e = rad(el);
  return {
    right: [Math.cos(a), 0, -Math.sin(a)],
    up: [-Math.sin(a) * Math.sin(e), Math.cos(e), -Math.cos(a) * Math.sin(e)],
    back: [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)]
  };
};

/** 世界坐标 → 画布像素；w 越小离镜头越近，≤ 0 表示在镜头背后 */
export const project = (camera: Camera, point: Vec3): { x: number; y: number; w: number } => {
  const { right, up, back } = axes(camera.az, camera.el);
  const from: Vec3 = [point[0] - camera.target[0], point[1] - camera.target[1], point[2] - camera.target[2]];
  const w = 1 - dot(from, back) * camera.depth;
  return { x: camera.x + camera.scale * dot(from, right) / w, y: camera.y - camera.scale * dot(from, up) / w, w };
};

/** 画布上一点看出去的视线：起点和方向 */
export const ray = (camera: Camera, x: number, y: number): { from: Vec3; to: Vec3 } => {
  const { right, up, back } = axes(camera.az, camera.el), r = (x - camera.x) / camera.scale, u = (camera.y - y) / camera.scale;
  const on = ([0, 1, 2] as const).map((i) => camera.target[i] + right[i] * r + up[i] * u) as unknown as Vec3;
  const reach = camera.depth > 0 ? 1 / camera.depth : 4000;
  const eye = ([0, 1, 2] as const).map((i) => (camera.depth > 0 ? camera.target[i] : on[i]) + back[i] * reach) as unknown as Vec3;
  return { from: eye, to: [on[0] - eye[0], on[1] - eye[1], on[2] - eye[2]] };
};
/** 视线先碰到哪个盒子；返回距离系数，没碰到是 Infinity */
export const hitBox = ({ from, to }: { from: Vec3; to: Vec3 }, low: Vec3, high: Vec3): number => {
  let near = 0, far = Infinity;
  for (const i of [0, 1, 2] as const) {
    if (Math.abs(to[i]) < 1e-9) { if (from[i] < low[i] || from[i] > high[i]) return Infinity; continue; }
    const a = (low[i] - from[i]) / to[i], b = (high[i] - from[i]) / to[i];
    near = Math.max(near, Math.min(a, b)); far = Math.min(far, Math.max(a, b));
  }
  return near <= far ? near : Infinity;
};

/** 给 WebGL 用的 4×4 矩阵（按列存放）。near / far 是相对目标的前后范围（方块）。 */
export const matrix = (camera: Camera, width: number, height: number, near = 1300, far = 1700): Float32Array => {
  const { right, up, back } = axes(camera.az, camera.el), p = camera.depth;
  const front = p > 0 ? Math.min(near, 1 / p - 2) : near;
  const b = -((1 - p * front) + (1 + p * far)) / (front + far), a = (1 + p * far) + b * far;
  const ox = camera.x / width * 2 - 1, oy = 1 - camera.y / height * 2, sx = camera.scale / width * 2, sy = camera.scale / height * 2;
  const out = new Float32Array(16), shift = [-dot(right, camera.target), -dot(up, camera.target), -dot(back, camera.target)] as const;
  const column = (i: number, r: number, u: number, v: number, one: number): void => {
    const w = one - v * p;
    out[i * 4] = r * sx + ox * w; out[i * 4 + 1] = u * sy + oy * w; out[i * 4 + 2] = a * one + b * v; out[i * 4 + 3] = w;
  };
  for (let i = 0; i < 3; i++) column(i, right[i]!, up[i]!, back[i]!, 0);
  column(3, shift[0], shift[1], shift[2], 1);
  return out;
};

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
/** 方位角走近路：从 170° 到 −170° 只转 20° */
export const turn = (from: number, to: number): number => from + ((to - from) % 360 + 540) % 360 - 180;

export const mixCamera = (a: Camera, b: Camera, t: number): Camera => ({
  target: [lerp(a.target[0], b.target[0], t), lerp(a.target[1], b.target[1], t), lerp(a.target[2], b.target[2], t)],
  az: lerp(a.az, turn(a.az, b.az), t),
  el: lerp(a.el, b.el, t),
  scale: a.scale * (b.scale / a.scale) ** t,
  depth: lerp(a.depth, b.depth, t),
  x: lerp(a.x, b.x, t),
  y: lerp(a.y, b.y, t)
});

/**
 * 首屏同机位照片的真实机位，由画面里能对上坐标的墙角反算，误差约一个像素。
 * 所以照片可以原地化成白膜，连屋顶上的五个字都不会错位。
 */
const HERO = { eye: [160.783, -48.723, -570.148] as Vec3, yaw: 50.156, pitch: 6.214, fov: 65.275, width: 2560, height: 1494, reach: 175 } as const;
/** 站在哪里拍的 */
export const heroEye = HERO.eye;
/** 照片在画面里摆在哪里（像素） */
export interface Box { readonly left: number; readonly top: number; readonly width: number }
/** 照片裁掉的左边距与裁后宽度（原图像素），高度没有裁。首页的样式也从这里算（lib/sky.ts 的 skyStyle），手机版换图的同时机位跟着换 */
export const heroCrop = { wide: { left: 0, width: 1985 }, narrow: { left: 873, width: 1002 } } as const;
export const heroCamera = (box: Box, crop: { left: number; width: number } = heroCrop.wide): Camera => {
  const back = axes(-HERO.yaw, -HERO.pitch).back, k = box.width / crop.width;
  return {
    target: [HERO.eye[0] - back[0] * HERO.reach, HERO.eye[1] - back[1] * HERO.reach, HERO.eye[2] - back[2] * HERO.reach],
    az: -HERO.yaw, el: -HERO.pitch, depth: 1 / HERO.reach,
    scale: HERO.height / 2 / Math.tan(rad(HERO.fov) / 2) / HERO.reach * k,
    x: box.left + (HERO.width / 2 - crop.left) * k, y: box.top + HERO.height / 2 * k
  };
};
