/**
 * 校园白膜的渲染引擎：WebGL2，没有第三方库。
 * 数据由 scripts/campus-model.mjs 从社团 3D 地图生成，约十万个矩形，光照事先烘焙好，
 * 所以每一帧只是把矩形画出来，手机也转得动。浏览器不支持、开了省流量或显卡掉线时返回 null / 触发 onLost，页面改用静态图。
 *
 * createEngine() 只管往一块画布上画，网页里、后台线程里都能跑：首页用后台线程（remote.ts → engine.ts），
 * 沙盘的标记要和模型同一帧动，用 openModel() 在网页里画。
 * 准备工作（编译着色器、还原几何、传贴图）拆成一小段一小段做，中间让一让，不一口气占住线程。
 */
import { buildings } from '../lib/massing';
import { areas, walkPath } from '../lib/campus';
import { axes, heroEye, matrix, type Camera } from '../lib/camera';
import type { Look, Rgb } from '../lib/looks';
import { unseen } from './prerender';
import { LATE, RAGGED, type Paint } from './tint';

export interface Frame {
  readonly camera: Camera;
  /** 白膜的光线 */
  readonly look: Look;
  /** 染上原色以后的光线；不填就和白膜一样 */
  readonly lit?: Look;
  /** 哪些地方有颜色（tint.ts） */
  readonly paint: Paint;
  /** 0 → 1：楼宇从 seed 附近开始一栋栋立起来 */
  readonly grow: number;
  /** 1 = 立体，0 = 压平成平面图 */
  readonly height: number;
  /** 正在指着的楼：编号与高亮程度 */
  readonly hot: number;
  readonly hotness: number;
  /** 游览路线走到多长（方块）：走过的是实线，前面的是虚线；0 = 不画 */
  readonly path: number;
  /** 首页开场用：0 → 1，从站的地方往外，一格一格由照片化成白膜；没化到的地方留空，露出底下的照片。默认 1 */
  readonly turn?: number;
}
/** 画布在页面上占多大（像素） */
export interface Size { readonly width: number; readonly height: number }
export interface Model {
  draw(frame: Frame, size: Size, density: number): void;
  /** 夜里的窗灯单独下载，用到才取 */
  lamps(): Promise<void>;
  /** 放掉显存和 WebGL 上下文，画布一并拿走 */
  dispose(): void;
  /** 显卡最近画一帧要多少毫秒。在后台线程里画的才有，网页里画的看动画帧的间隔就知道 */
  pace?(): number;
}
export interface ModelOptions {
  /** 楼从哪里开始立起来：中心、多近算最先、再走多远算最后 */
  readonly seed?: readonly [x: number, z: number, near: number, reach: number];
  /** 显卡掉线，画面没了 */
  readonly onLost?: () => void;
  /** 后台线程已经取好、还原好的数据（remote.ts 的 fetchParts）；没有就自己取 */
  readonly parts?: Parts | undefined;
}
export interface Engine { draw(frame: Frame, size: Size, density: number): void; lamps(): Promise<void>; dispose(): void; /** 等显卡把交代过的事都做完 */ idle(): Promise<void> }

const FILES = '/assets/model/';
/** 几份数据必须是同一次生成的，网址都带上标签里的那个指纹（lib/stamp.ts） */
const fileOf = (version: string) => (name: string): string => `${FILES}${name}?v=${version}`;
/** 第 0 项留给「哪处都不是」，所以比地点数、最大楼号各多一个 */
const PLACES = areas.length + 1, ZONES = Math.max(...buildings.map(({ no }) => no)) + 1;
/**
 * 首屏照片化成白膜的先后：脚下的草地最先，一路往远处，楼从下往上，屋顶的校名最后。
 * near、far 是画面里最近和最远的地面（方块）。距离按「每远一倍走同样多」来算，前沿在屏幕上才是匀速的。
 * pixels 是一格在屏幕上的大小；ground、wall 是边缘先后不齐的格数。
 */
const MELT = { near: 18, far: 330, tall: 46, byDistance: .54, byHeight: .43, pixels: 11, ground: 5, wall: 2.6, glow: .022 } as const;
const float = (value: number): string => (Number.isInteger(value) ? value.toFixed(1) : String(value));

const QUAD_VERTEX = `#version 300 es
precision highp float;
layout(location=0) in uvec4 a; // 平面与朝向、起点、楼号
layout(location=1) in uvec4 b; // 宽、高、图集位置
uniform mat4 view; uniform vec3 origin; uniform vec4 seed; uniform float ground, grow, height; uniform vec2 centre[${ZONES}];
out vec2 uv; out vec3 world, cube; flat out vec4 rect; flat out int zone;
float raise(vec2 at) {
  float wait = clamp((distance(at, seed.xy) - seed.z) / seed.w, 0., 1.), t = clamp((grow * 1.4 - wait) / .4, 0., 1.), s = 1. - t;
  return 1. - 1.9 * s * s * s + .9 * s * s;
}
void main() {
  int side = int(a.x >> 12u); float plane = float((a.x & 4095u) + uint(side & 1));
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1), size = vec2(b.xy), p = vec2(a.yz) + corner * size + (corner * 2. - 1.) * .012;
  world = origin + (side < 2 ? vec3(plane, p.y, p.x) : side < 4 ? vec3(p.x, plane, p.y) : vec3(p.x, p.y, plane));
  cube = world - (side < 2 ? vec3(1, 0, 0) : side < 4 ? vec3(0, 1, 0) : vec3(0, 0, 1)) * (float(side & 1) - .5);
  zone = int(a.w);
  float lift = world.y - ground;
  if (lift > 0.) { // 三格以下的路沿和台阶不跟着升降，否则大块地面之间会裂开缝
    float low = zone > 0 ? 0. : min(lift, 3.);
    world.y = ground + (low + (lift - low) * max(.03, raise(zone > 0 ? centre[zone] : world.xz))) * max(.03, height);
  }
  uv = vec2(b.zw) + corner * size; rect = vec4(vec2(b.zw) + .5, vec2(b.zw) + size - .5);
  gl_Position = view * vec4(world, 1.);
}`;
const QUAD_FRAGMENT = `#version 300 es
precision highp float;
in vec2 uv; in vec3 world, cube; flat in vec4 rect; flat in int zone;
uniform sampler2D sunMap, skyMap, paint, lamp, area;
uniform vec2 atlas; uniform vec4 areaBox, wave; uniform vec3 sunC[2], skyC[2], fillC[2], lampC[2], clayC; uniform float colour, strength, hotness, turn, focal, ground, focus[${PLACES}]; uniform int hot;
out vec4 pixel;
vec3 film(vec3 x) { return clamp((x * (2.35 * x + .03)) / (x * (2.25 * x + .55) + .12), 0., 1.); }
float dice(vec3 block) { return fract(sin(dot(block, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
vec3 light(int i, float sun, float sky, float night) { return sunC[i] * sun + skyC[i] * sky * .66 + fillC[i] * mix(.7, 1., sky) + lampC[i] * night; }
void main() {
  vec2 u = clamp(uv, rect.xy, rect.zw) / atlas;
  float sun = texture(sunMap, u).r, sky = texture(skyMap, u).r;
  // 方块之间的颜色边界保持清楚，但缩小时不闪
  vec2 f = max(fwidth(uv), 1e-4), cell = floor(uv), in1 = uv - cell, sharp = clamp(in1 / f, 0., .5) + clamp((in1 - 1.) / f + .5, 0., .5);
  vec3 own = pow(texture(paint, clamp(cell + sharp, rect.xy, rect.zw) / atlas).rgb, vec3(2.2));
  vec3 clay = clayC * mix(.7, 1.08, smoothstep(0., .6, dot(own, vec3(.2126, .7152, .0722))));
  vec2 at = (world.xz - areaBox.xy) / areaBox.zw;
  int id = int(texelFetch(area, clamp(ivec2(at * vec2(textureSize(area, 0))), ivec2(0), textureSize(area, 0) - 1), 0).r * 255. + .5);
  float picked = id > 0 ? focus[id] * smoothstep(0., 1., texture(area, at).g) : 0.;
  float level = max(colour, picked), fresh = 0.;
  float late = clamp(cube.y - ground, 0., 80.) * ${float(LATE)};
  if (wave.w > 0.) { // 一格一格往外染：前沿推到哪一格，哪一格就整格翻成原色，刚翻过来的先亮一下
    vec3 block = floor(cube / wave.w);
    float since = wave.z - distance((block.xz + .5) * wave.w, wave.xy) - dice(block) * wave.w * ${float(RAGGED)} - late;
    if (since > 0.) { level = max(level, strength); fresh = strength * (1. - smoothstep(0., wave.w * 2., since)); }
  } else if (wave.w < 0.) level = max(level, strength * smoothstep(0., -wave.w, wave.z - distance(world.xz, wave.xy) - late)); // 不分格子，柔和地铺开
  vec3 base = mix(mix(clay, own, level), vec3(.56, .36, .82), zone == hot ? hotness * .55 : 0.);
  float night = pow(texture(lamp, u).r, 2.6);
  vec3 lit = mix(light(0, sun, sky, night), light(1, sun, sky, night), level);
  pixel = vec4(mix(pow(film(base * lit), vec3(1. / 2.2)), vec3(1.), fresh * .5), 1.);
  if (turn < 1.) {
    // 远处用大格、近处用小格，屏幕上看都差不多大。大小按 4 块见方的一组来定，同一格里的像素才会选到同一种
    vec3 group = (floor(cube / 4.) + .5) * 4.;
    float size = exp2(clamp(floor(log2(${float(MELT.pixels)} * distance(group, vec3(${heroEye.map(float).join(', ')})) / focal) + .5), -3., 2.));
    vec3 block = floor(cube / size), middle = (block + .5) * size;
    float chance = dice(block), away = distance(middle.xz, vec2(${float(heroEye[0])}, ${float(heroEye[2])})) + chance * size * ${float(MELT.ground)}, high = max(middle.y - ground, 0.) + fract(chance * 7.31) * size * ${float(MELT.wall)};
    float when = ${float(MELT.byDistance)} * clamp(log2(max(away, 1.) / ${float(MELT.near)}) / log2(${float(MELT.far / MELT.near)}), 0., 1.) + ${float(MELT.byHeight)} * clamp(high / ${float(MELT.tall)}, 0., 1.), since = turn - when;
    pixel = since < 0. ? vec4(0.) : vec4(mix(pixel.rgb, vec3(1.), .6 * (1. - smoothstep(0., ${float(MELT.glow)}, since))), 1.);
  }
}`;
/** 桌面影子与游览路线：一张平铺的影子图，一条贴地的带子 */
const FLAT_VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec4 a; uniform mat4 view; uniform vec4 box; uniform float level; out vec2 uv; out float along;
void main() { bool table = box.z > 0.; vec3 p = table ? vec3(box.x + a.x * box.z, level, box.y + a.y * box.w) : a.xyz; uv = a.xy; along = a.w; gl_Position = view * vec4(p, 1.); }`;
const FLAT_FRAGMENT = `#version 300 es
precision highp float;
in vec2 uv; in float along; uniform sampler2D shade; uniform vec4 box; uniform vec4 tint; uniform float upto; out vec4 pixel;
void main() {
  float k = tint.a;
  if (box.z > 0.) { vec2 edge = min(uv, 1. - uv); k *= texture(shade, uv).r * smoothstep(0., .1, min(edge.x, edge.y)); }
  else { k *= min(1., upto / 6.); if (along > upto) { if (fract((along - upto) / 6.) < .5) discard; k *= .62; } }
  pixel = vec4(tint.rgb * k, k);
}`;

/**
 * 抗锯齿：先把模型画到一张贴图上，再过一遍这个，只沿着明暗交界的边线抹平。
 * 不用浏览器自带的多重采样：它要占好几倍显存，访客开着游戏逛网站时，同样的画面一张要 40 到 80 毫秒；这样做只多几趟取色，一张几毫秒。
 * 做法是 FXAA：找到这个像素挨着的边，顺着边往两头走，看它在哪里错开一格，错得越近抹得越多。
 */
const SMOOTH_VERTEX = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.), 0., 1.); }`;
const SMOOTH_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D shot; out vec4 pixel;
// 透明的地方（还没化开的照片）和白膜之间也是一条边，所以把不透明度也算进亮度
float lum(vec4 c) { return dot(c, vec4(.26, .5, .1, .14)); }
float near(ivec2 p, ivec2 last) { return lum(texelFetch(shot, clamp(p, ivec2(0), last), 0)); }
void main() {
  vec2 texel = 1. / vec2(textureSize(shot, 0)), at = gl_FragCoord.xy * texel; ivec2 p = ivec2(gl_FragCoord.xy), last = textureSize(shot, 0) - 1;
  vec4 middle = texelFetch(shot, p, 0); pixel = middle;
  float m = lum(middle), n = near(p + ivec2(0, 1), last), s = near(p - ivec2(0, 1), last), e = near(p + ivec2(1, 0), last), w = near(p - ivec2(1, 0), last);
  float high = max(m, max(max(n, s), max(e, w))), low = min(m, min(min(n, s), min(e, w))), range = high - low;
  if (range < max(.022, high * .08)) return;
  float ne = near(p + ivec2(1, 1), last), nw = near(p + ivec2(-1, 1), last), se = near(p + ivec2(1, -1), last), sw = near(p + ivec2(-1, -1), last);
  bool flat_ = abs(nw + sw - 2. * w) + 2. * abs(n + s - 2. * m) + abs(ne + se - 2. * e) >= abs(nw + ne - 2. * n) + 2. * abs(w + e - 2. * m) + abs(sw + se - 2. * s);
  float up = flat_ ? n : e, down = flat_ ? s : w, rise = abs(up - m), fall = abs(down - m);
  vec2 across = flat_ ? vec2(0, texel.y) : vec2(texel.x, 0), along = flat_ ? vec2(texel.x, 0) : vec2(0, texel.y);
  float side = rise >= fall ? 1. : -1., edge = .5 * (m + (rise >= fall ? up : down)), limit = .25 * max(rise, fall);
  vec2 start = at + across * side * .5;
  float go[10] = float[10](1., 2., 3., 4., 5.5, 7.5, 10., 14., 20., 28.), a = 28., b = 28., da = 0., db = 0.; bool doneA = false, doneB = false;
  for (int i = 0; i < 10 && !(doneA && doneB); i++) {
    if (!doneA) { da = lum(textureLod(shot, start - along * go[i], 0.)) - edge; a = go[i]; doneA = abs(da) >= limit; }
    if (!doneB) { db = lum(textureLod(shot, start + along * go[i], 0.)) - edge; b = go[i]; doneB = abs(db) >= limit; }
  }
  float shift = ((a < b ? da : db) < 0.) != (m < edge) ? .5 - min(a, b) / (a + b) : 0.;
  // 单个冒头的小点没有长边可找，按它比四周突出多少来抹
  float dot_ = clamp(abs((2. * (n + s + e + w) + ne + nw + se + sw) / 12. - m) / range, 0., 1.); dot_ = dot_ * dot_ * (3. - 2. * dot_);
  pixel = textureLod(shot, at + across * side * max(shift, dot_ * dot_ * .6), 0.);
}`;

/** 让一让。浏览器在后台提前打开的页面，定时器一秒才走一格，一步步等下来要十来秒，所以那时改走消息，排到队尾就回来 */
const pause = (ms = 0): Promise<void> => new Promise((done) => {
  if (!unseen()) { setTimeout(done, ms); return; }
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => { port1.close(); done(); };
  port2.postMessage(0);
});
const inflate = async (url: string): Promise<ArrayBuffer> => {
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`沙盘文件没有取到：${url}`);
  return new Response(response.body.pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
};
const picture = async (url: string): Promise<ImageBitmap> => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`沙盘文件没有取到：${url}`);
  return createImageBitmap(await response.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
};

interface Header { quads: number; atlas: [number, number]; origin: [number, number, number]; ground: number; table: number; shadow: { x: number; z: number; width: number; height: number } }
/** 按朝向分段，背对镜头的整段不画 */
export interface Mesh { header: Header; data: Uint16Array; ranges: { side: number; first: number; count: number }[]; atlasWidth: number }

/** 还原几何：每条记录 8 个字节，按列存放；图集位置按生成时的规则重排一遍得到 */
export function readMesh(buffer: ArrayBuffer): Mesh {
  const bytes = new Uint8Array(buffer), length = new DataView(buffer).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + length))) as Header;
  const n = header.quads, body = bytes.subarray(4 + length), column = (i: number): Uint8Array => body.subarray(i * n, (i + 1) * n);
  const [k0, k1, u0, u1, v0, v1, w, h] = [0, 1, 2, 3, 4, 5, 6, 7].map(column) as [Uint8Array, Uint8Array, Uint8Array, Uint8Array, Uint8Array, Uint8Array, Uint8Array, Uint8Array];
  const counts = new Int32Array(8);
  for (let i = 0; i < n; i++) { const side = k1[i]! >> 4; counts[side] = counts[side]! + 1; }
  const ranges: Mesh['ranges'] = [], next = new Int32Array(8);
  for (let side = 0, first = 0; side < 8; side++) { next[side] = first; if (counts[side]) ranges.push({ side, first, count: counts[side]! }); first += counts[side]!; }
  const data = new Uint16Array(n * 8), [ox, , oz] = header.origin, atlasWidth = header.atlas[0];
  for (let i = 0, x = 0, y = 0, row = 0; i < n; i++) {
    const key = k0[i]! | k1[i]! << 8, side = key >> 12, plane = key & 4095, u = u0[i]! | u1[i]! << 8, v = v0[i]! | v1[i]! << 8;
    if (x + w[i]! > atlasWidth) { x = 0; y += row; row = 0; }
    if (!row) row = h[i]!;
    // 楼号按矩形中心判断，一栋楼的所有面才会一起升降
    const middleU = u + w[i]! / 2, middleV = v + h[i]! / 2, wx = ox + (side < 2 ? plane : middleU), wz = oz + (side < 2 ? middleU : side < 4 ? middleV : plane);
    let zone = 0;
    for (const { no, box } of buildings) if (wx >= box[0] && wx <= box[1] && wz >= box[2] && wz <= box[3]) { zone = no; break; }
    data.set([key, u, v, zone, w[i]!, h[i]!, x, y], next[side]! * 8);
    next[side] = next[side]! + 1; x += w[i]!;
  }
  return { header, data, ranges, atlasWidth };
}

/** 每处地点的范围画成一张小图：红 = 地点序号，绿 = 离边界多远（边缘才能柔和过渡） */
const AREA = { x: -212, z: -778, width: 784, height: 824, cell: 2 } as const;
async function drawAreas(rest: () => Promise<void>): Promise<{ data: Uint8Array; width: number; height: number }> {
  const width = AREA.width / AREA.cell, height = AREA.height / AREA.cell, data = new Uint8Array(width * height * 2);
  for (const [index, polygons] of areas.entries()) for (const polygon of polygons) {
    await rest();
    const xs = polygon.map((p) => p[0]), zs = polygon.map((p) => p[1]);
    const from = (values: number[], start: number): number => Math.max(0, Math.floor((Math.min(...values) - start) / AREA.cell)), to = (values: number[], start: number, max: number): number => Math.min(max - 1, Math.ceil((Math.max(...values) - start) / AREA.cell));
    for (let row = from(zs, AREA.z); row <= to(zs, AREA.z, height); row++) for (let col = from(xs, AREA.x); col <= to(xs, AREA.x, width); col++) {
      const x = AREA.x + (col + .5) * AREA.cell, z = AREA.z + (row + .5) * AREA.cell;
      let inside = false, near = Infinity;
      for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const [ax, az] = polygon[i]!, [bx, bz] = polygon[j]!;
        if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) inside = !inside;
        const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2)));
        near = Math.min(near, Math.hypot(x - ax - t * (bx - ax), z - az - t * (bz - az)));
      }
      const soft = Math.round(Math.min(1, near / 6) * 255), at = (row * width + col) * 2;
      if (inside && soft > data[at + 1]!) { data[at] = index + 1; data[at + 1] = soft; }
    }
  }
  return { data, width, height };
}

/** 模型要用的全部数据：取回来、还原好，只差交给显卡。这一步不碰显卡，可以整个放在后台线程里做 */
export interface Parts { readonly mesh: Mesh; readonly area: { readonly data: Uint8Array; readonly width: number; readonly height: number }; readonly sun: ImageBitmap; readonly sky: ImageBitmap; readonly paint: ImageBitmap; readonly shade: ImageBitmap }
/** 占线程超过 8 毫秒就让一让，别的事（滚动、点按）先走 */
const breather = (): () => Promise<void> => { let since = performance.now(); return async () => { if (performance.now() - since > 8) { await pause(); since = performance.now(); } }; };
export async function loadParts(version: string): Promise<Parts> {
  const from = fileOf(version), [buffer, sun, sky, paint, shade] = await Promise.all([inflate(from('campus.bin')), picture(from('sun.webp')), picture(from('sky.webp')), picture(from('colour.webp')), picture(from('shadow.webp'))]);
  const mesh = readMesh(buffer);
  return { mesh, area: await drawAreas(breather()), sun, sky, paint, shade };
}

/** 路线铺成 3 格宽的带子：每个转折两侧各一个点 */
const ribbon = (level: number): Float32Array => {
  const out: number[] = [];
  let along = 0;
  walkPath.forEach(([x, z], i) => {
    const [px, pz] = walkPath[Math.max(0, i - 1)]!, [nx, nz] = walkPath[Math.min(walkPath.length - 1, i + 1)]!, l = Math.hypot(nx - px, nz - pz) || 1;
    along += i ? Math.hypot(x - px, z - pz) : 0;
    for (const s of [-1.5, 1.5]) out.push(x - (nz - pz) / l * s, level, z + (nx - px) / l * s, along);
  });
  return new Float32Array(out);
};
export const walkLength = walkPath.reduce((sum, [x, z], i) => i ? sum + Math.hypot(x - walkPath[i - 1]![0], z - walkPath[i - 1]![1]) : 0, 0);

/** 能不能跑实时沙盘：省流量模式不主动下载，旧浏览器用静态图 */
const canRender = (): boolean => {
  const saver = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;
  return !saver && typeof DecompressionStream === 'function' && typeof createImageBitmap === 'function' && typeof WebGL2RenderingContext === 'function';
};

/**
 * 在 host 里开一块画布，把模型装进去。画布由这里建、由 dispose() 拿走：
 * 上下文放掉以后那块画布就不能再用了，从别的页面后退回来时要换一块新的。
 */
export async function openModel(host: HTMLElement, options: ModelOptions = {}): Promise<Model | null> {
  const canvas = document.createElement('canvas'), engine = await createEngine(canvas, host.dataset.version ?? '', { ...options, onLost: () => { canvas.remove(); options.onLost?.(); } });
  if (!engine) return null;
  host.replaceChildren(canvas);
  return { draw: engine.draw, lamps: engine.lamps, dispose() { engine.dispose(); canvas.remove(); } };
}

/** 楼立起一半、照片化到一半的一张小画：先画一遍，显卡把要用的都备好，真正开始滚动时第一帧不用等 */
const WARM: Frame = { camera: { target: [318, -20, -640], az: -70, el: 38, scale: .02, x: 8, y: 8, depth: 0 }, look: { sun: [1, 1, 1], sky: [1, 1, 1], fill: [1, 1, 1], lamp: [0, 0, 0], clay: [1, 1, 1], exposure: 1, shadow: .2 }, paint: { colour: 0, focus: [], wave: { x: 318, z: -640, radius: 200, cell: 16, strength: 1 } }, grow: .5, height: 1, hot: 0, hotness: 0, path: 0, turn: .5 };

/** 把模型装进一块画布。没有显卡、浏览器不支持时返回 null */
export async function createEngine(canvas: HTMLCanvasElement | OffscreenCanvas, version: string, options: ModelOptions = {}): Promise<Engine | null> {
  if (!canRender()) return null;
  const files = options.parts ? Promise.resolve(options.parts) : loadParts(version);
  // 没有显卡、只能靠处理器硬算的机器上，一帧要好几秒：这种情况直接用静态图
  const gl = (canvas as HTMLCanvasElement).getContext('webgl2', { alpha: true, antialias: false, premultipliedAlpha: true, powerPreference: 'default', failIfMajorPerformanceCaveat: true });
  if (!gl) { files.catch(() => undefined); return null; }
  let lost = false, lampFiles: Promise<void> | null = null;
  const release = (): void => { lost = true; gl.getExtension('WEBGL_lose_context')?.loseContext(); };
  /** 等显卡把交代过的事都做完。传完一样就等一等，网页自己的画面才插得进来 */
  const idle = async (): Promise<void> => {
    const mark = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    while (mark && !lost && !gl.isContextLost() && gl.getSyncParameter(mark, gl.SYNC_STATUS) !== gl.SIGNALED) await pause(2);
    gl.deleteSync(mark);
  };

  // 着色器和数据同时准备。编译交给显卡驱动在后台做，做好了再问结果：直接问会把整个显卡进程堵住，连网页本身的滚动都跟着停
  const program = (vertex: string, fragment: string): { use: WebGLProgram; at: (name: string) => WebGLUniformLocation | null } => {
    const made = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) { const shader = gl.createShader(type)!; gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(made, shader); }
    gl.linkProgram(made);
    const found = new Map<string, WebGLUniformLocation | null>();
    return { use: made, at: (name) => { if (!found.has(name)) found.set(name, gl.getUniformLocation(made, name)); return found.get(name)!; } };
  };
  const quads = program(QUAD_VERTEX, QUAD_FRAGMENT), flats = program(FLAT_VERTEX, FLAT_FRAGMENT), smooth = program(SMOOTH_VERTEX, SMOOTH_FRAGMENT), background = gl.getExtension('KHR_parallel_shader_compile');
  const loaded = await files.catch((error: unknown) => { release(); throw error; });
  if (background) while (!gl.isContextLost() && [quads, flats, smooth].some(({ use }) => !gl.getProgramParameter(use, background.COMPLETION_STATUS_KHR))) await pause(6);
  if (gl.isContextLost()) { release(); return null; }
  for (const { use } of [quads, flats, smooth]) if (!gl.getProgramParameter(use, gl.LINK_STATUS)) { const why = gl.getProgramInfoLog(use) ?? ''; release(); throw new Error(`沙盘着色器没有编译成功：${why}`); }
  const { mesh, area, sun, sky, paint, shade } = loaded, { header } = mesh, [atlasWidth, atlasHeight] = header.atlas;
  const texture = (unit: number, filter: number, fill: () => void): WebGLTexture => {
    const made = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, made);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    fill();
    for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, name, value);
    return made;
  };
  const grey = (image: ImageBitmap) => (): void => { gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, image); image.close(); };
  await idle(); texture(0, gl.LINEAR, grey(sun));
  await idle(); texture(5, gl.LINEAR, grey(sky));
  await idle(); texture(1, gl.LINEAR, () => { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, gl.RGB, gl.UNSIGNED_BYTE, paint); paint.close(); });
  await idle();
  texture(2, gl.LINEAR, () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(1)));
  texture(3, gl.LINEAR, () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, area.width, area.height, 0, gl.RG, gl.UNSIGNED_BYTE, area.data));
  texture(4, gl.LINEAR, grey(shade));
  await idle();

  const array = (data: ArrayBufferView<ArrayBuffer>): WebGLBuffer => { const made = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, made); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); return made; };
  const quadArray = gl.createVertexArray(), flatArray = gl.createVertexArray(), pathArray = gl.createVertexArray();
  gl.bindVertexArray(quadArray);
  const instances = array(mesh.data as Uint16Array<ArrayBuffer>);
  for (const slot of [0, 1]) { gl.enableVertexAttribArray(slot); gl.vertexAttribDivisor(slot, 1); }
  const path = ribbon(header.ground + 2.2);
  for (const [vao, data] of [[flatArray, new Float32Array([0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0])], [pathArray, path as Float32Array<ArrayBuffer>]] as const) {
    gl.bindVertexArray(vao); array(data); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
  }

  const seed = options.seed ?? [318, -640, 0, 760];
  gl.useProgram(quads.use);
  ['sunMap', 'paint', 'lamp', 'area', '', 'skyMap'].forEach((name, unit) => { if (name) gl.uniform1i(quads.at(name), unit); });
  gl.uniform2f(quads.at('atlas'), atlasWidth, atlasHeight);
  gl.uniform3f(quads.at('origin'), ...header.origin);
  gl.uniform1f(quads.at('ground'), header.ground + 1);
  gl.uniform4f(quads.at('seed'), ...seed);
  gl.uniform4f(quads.at('areaBox'), AREA.x, AREA.z, AREA.width, AREA.height);
  const centres = new Float32Array(ZONES * 2);
  for (const { no, box } of buildings) centres.set([(box[0] + box[1]) / 2, (box[2] + box[3]) / 2], no * 2);
  gl.uniform2fv(quads.at('centre[0]'), centres);
  gl.useProgram(flats.use);
  gl.uniform1i(flats.at('shade'), 4);
  gl.useProgram(smooth.use);
  gl.uniform1i(smooth.at('shot'), 6);
  // 模型先画在这张贴图上，画布多大它就多大
  const shot = texture(6, gl.LINEAR, () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)), deep = gl.createRenderbuffer(), sheet = gl.createFramebuffer(), blank = gl.createVertexArray();
  let sheetWidth = 0, sheetHeight = 0;
  const fit = (width: number, tall: number): void => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, sheet);
    if (width === sheetWidth && tall === sheetHeight) return;
    sheetWidth = width; sheetHeight = tall;
    gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, shot); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, tall, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindRenderbuffer(gl.RENDERBUFFER, deep); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, tall);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, shot, 0); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, deep);
  };
  gl.enable(gl.DEPTH_TEST);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  canvas.addEventListener('webglcontextlost', (event) => { event.preventDefault(); if (lost) return; lost = true; options.onLost?.(); });

  const focusValues = new Float32Array(PLACES);
  /** 两种光线（白膜、原色）的同一项放进一个数组，曝光事先乘好 */
  const pair = (a: Look, b: Look, name: 'sun' | 'sky' | 'fill' | 'lamp'): number[] => [a, b].flatMap((one) => (one[name] as Rgb).map((value) => value * one.exposure));
  const engine: Engine = {
    draw({ camera, look, lit = look, paint: { colour, focus, wave }, grow, height, hot, hotness, path: upto, turn = 1 }, { width: across, height: down }, density) {
      if (lost) return;
      const width = Math.max(1, Math.round(across * density)), tall = Math.max(1, Math.round(down * density));
      if (canvas.width !== width || canvas.height !== tall) { canvas.width = width; canvas.height = tall; }
      const view = matrix(camera, across || 1, down || 1);
      fit(width, tall);
      gl.viewport(0, 0, width, tall); gl.enable(gl.DEPTH_TEST);
      gl.clearColor(0, 0, 0, 0); gl.disable(gl.BLEND); gl.depthMask(true); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      gl.useProgram(quads.use);
      gl.uniformMatrix4fv(quads.at('view'), false, view);
      for (const name of ['sun', 'sky', 'fill', 'lamp'] as const) gl.uniform3fv(quads.at(`${name}C[0]`), pair(look, lit, name));
      gl.uniform3f(quads.at('clayC'), ...look.clay);
      gl.uniform4f(quads.at('wave'), wave?.x ?? 0, wave?.z ?? 0, wave?.radius ?? 0, wave?.cell ?? 0);
      for (const [name, value] of [['colour', colour], ['strength', wave?.strength ?? 0], ['grow', grow], ['height', height], ['hotness', hotness], ['turn', turn], ['focal', camera.depth > 0 ? camera.scale / camera.depth : 1e3]] as const) gl.uniform1f(quads.at(name), value);
      gl.uniform1i(quads.at('hot'), hot || -1);
      focusValues.fill(0); focus.forEach((value, i) => { focusValues[i + 1] = value; });
      gl.uniform1fv(quads.at('focus[0]'), focusValues);
      gl.bindVertexArray(quadArray); gl.bindBuffer(gl.ARRAY_BUFFER, instances);
      const { back } = axes(camera.az, camera.el), size = [784, 104, 824];
      for (const { side, first, count } of mesh.ranges) {
        const axis = side >> 1, towards = back[axis]!, eye = camera.depth > 0 ? camera.target[axis]! + towards / camera.depth : Math.sign(towards) * 1e9, low = header.origin[axis]!;
        if (side & 1 ? eye <= low : eye >= low + size[axis]!) continue;
        gl.vertexAttribIPointer(0, 4, gl.UNSIGNED_SHORT, 16, first * 16); gl.vertexAttribIPointer(1, 4, gl.UNSIGNED_SHORT, 16, first * 16 + 8);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
      }

      gl.useProgram(flats.use); gl.enable(gl.BLEND); gl.depthMask(false);
      gl.uniformMatrix4fv(flats.at('view'), false, view);
      if (upto > 0) {
        gl.uniform4f(flats.at('box'), 0, 0, 0, 0); gl.uniform4f(flats.at('tint'), .47, .13, .67, .92); gl.uniform1f(flats.at('upto'), upto);
        gl.bindVertexArray(pathArray); gl.drawArrays(gl.TRIANGLE_STRIP, 0, path.length / 4);
      }
      const { shadow } = header;
      gl.uniform4f(flats.at('box'), shadow.x, shadow.z, shadow.width, shadow.height); gl.uniform1f(flats.at('level'), header.table);
      gl.uniform4f(flats.at('tint'), .12, .07, .2, look.shadow * (.35 + .65 * height * grow) * Math.max(0, turn * 6 - 5));
      gl.bindVertexArray(flatArray); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
      gl.useProgram(smooth.use); gl.bindVertexArray(blank); gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    lamps() {
      lampFiles ??= picture(fileOf(version)('lamp.webp')).then((image) => { if (!lost) texture(2, gl.LINEAR, grey(image)); });
      return lampFiles;
    },
    idle,
    dispose: release
  };
  engine.draw(WARM, { width: 16, height: 16 }, 1);
  gl.clear(gl.COLOR_BUFFER_BIT); // 试画的那张不能露出来
  await engine.idle();
  if (lost || gl.isContextLost()) { release(); return null; }
  return engine;
}
