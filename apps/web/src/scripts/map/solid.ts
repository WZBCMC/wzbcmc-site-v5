/**
 * 3D 地图。全校的轻壳一直在，近处按显存上限换成原版材质的高清块（lib/map/pool.ts），两边共用一套光，换的时候交叉淡入。
 * 只在有东西变的时候画；离开、切到 2D、显卡掉线时，几何、贴图、线程、WebGL 上下文全部放掉。
 */
import {
  AddEquation, Box3, BufferAttribute, BufferGeometry, CustomBlending, DataArrayTexture, DataTexture, DoubleSide, Frustum, FrontSide, GLSL3, Group as Bundle, InstancedBufferGeometry, InstancedInterleavedBuffer,
  IntType, InterleavedBufferAttribute, LinearFilter, LinearSRGBColorSpace, Matrix4, Mesh, OneFactor, PerspectiveCamera, Points, RawShaderMaterial, RGFormat, RGBAFormat, RGBAIntegerFormat, Scene, SrcAlphaFactor, UnsignedByteType, Vector2, Vector3, Vector4, WebGLRenderer,
  type IUniform, type Material
} from 'three';
import { hitBox, type Vec3 } from '../../lib/camera';
import { buildings } from '../../lib/massing';
import { targetAt, walked, walkPath, walk } from '../../lib/campus';
import type { Box, Cell, Chunk, Solid } from '../../lib/map/data';
import { lights, mixLight, type Light } from '../../lib/map/light';
import { ahead, cameraMatrix, clearView, coast, driftOf, ease, eyeGap, eyeOf, facing, flightTo, FLING, follow, FOV, frameUp, GLIDE, onScreen, panned, pivotAt, rayAt, sees as sightly, settle, STILL, swung, tidy, toPose, topAt, zoomed, type Drift, type Terrain, type World } from '../../lib/map/orbit';
import { GROUND, itemOf, mapItems, type Pose } from '../../lib/map/places';
import type { Frame } from '../../lib/map/plane';
import { shadeOf } from '../../lib/map/table';
import { Pool, rank } from '../../lib/map/pool';
import type { Tier } from '../../lib/map/tier';
import type { Sky } from '../../lib/sky';
import { hire } from './crew';
import type { Group, Shell, Slants } from './decode';
import { listen } from './gesture';
import { blockFragment, lampFragment, lampVertex, landFragment, landVertex, pathFragment, pathVertex, quadVertex, shellFragment, shellVertex, skyFragment, skyVertex, slantVertex } from './glsl';
import type { Goal, MapScene, SceneHost } from './scene';

interface Level { readonly width: number; readonly height: number; readonly raw?: string }
interface Materials {
  readonly arrays: Readonly<Record<string, { readonly width: number; readonly height: number; readonly layers: number; readonly levels: readonly Level[] }>>;
  readonly materials: readonly { readonly id: number; readonly name: string; readonly array: string; readonly rgb?: readonly number[]; readonly frames: readonly { readonly layer: number; readonly ticks: number }[] }[];
  readonly tints?: readonly number[];
}
const ARRAYS = ['16x16', '64x64', '64x32'] as const, TABLE = 2048, RAD = Math.PI / 180;
/** 材质分类：玻璃会透出窗光，树叶镜头能穿过去，水会反光，灯自己发亮 */
export const classOf = (name: string): number => (/glass/.test(name) ? 1 : /leaves|azalea/.test(name) ? 2 : /water/.test(name) ? 3 : /lantern|end_rod|froglight|glowstone|shroomlight|bulb/.test(name) ? 4 : 0);
export const overview: Pose = { target: [300, -45, -430], dist: 720, heading: 62, el: 36 };
/** 一栋楼的外墙上取几点：四面墙的上半截和中段 */
const facesOf = ({ min, max }: Box): readonly Vec3[] => [.45, .9].flatMap((up) => [[0, 0], [1, 0], [0, 1], [1, 1], [.5, .5]].map(([u, v]) => [min[0] + (max[0] - min[0]) * u!, min[1] + (max[1] - min[1]) * up, min[2] + (max[2] - min[2]) * v!] as Vec3));
/** 校园边上的几处：全景要把它们都装进画面 */
const EDGE: readonly Vec3[] = ([[332, -858], [628, -954], [850, -826], [1003, -691], [954, -632], [777, -506], [424, -237], [365, -140], [108, 12], [5, 13], [-113, -69], [-177, -113], [-169, -214], [-43, -477]] as const).map(([x, z]): Vec3 => [x, GROUND + 6, z]).concat([[104, 12, -10], [421, 10, -239], [-143, 10, -167]]); // 后面三个是最外面几栋楼的楼顶

export async function openSolid(host: SceneHost, solid: Solid, tier: Tier, first: Goal, sky: Sky): Promise<MapScene> {
  const { frame, pack } = host, canvas = document.createElement('canvas'), still = host.reduced || host.saveData;
  const context = canvas.getContext('webgl2', { antialias: tier.smooth, alpha: false, powerPreference: 'high-performance', stencil: false });
  if (!context) throw new Error('没有 WebGL2');
  const gl: WebGL2RenderingContext = context, stop = new AbortController(), crew = hire(tier.workers);
  // 材质表和轻壳同时下载，不排队：轻壳只差「哪些材质是树叶」这一项，材质表到了再补给后台线程
  const listed = fetch(solid.materials, { signal: stop.signal, cache: 'force-cache' }).then((answer) => answer.json() as Promise<Materials>);
  const parts = crew.ask({ shell: solid.shell, atlas: solid.atlas, ground: solid.ground }, undefined, listed.then(({ materials }) => ({ leaves: materials.flatMap(({ name }, row) => (classOf(name) === 2 ? [row] : [])) })));
  listed.catch(() => undefined); parts.catch(() => undefined); // 真正用到时再报错
  const gauge = new URLSearchParams(location.search).has('pool');
  let closed = false;
  const renderer = new WebGLRenderer({ canvas, context: gl, antialias: tier.smooth });
  renderer.outputColorSpace = LinearSRGBColorSpace; renderer.autoClear = false; renderer.info.autoReset = true;
  canvas.className = 'map-canvas'; frame.append(canvas);
  const scene = new Scene(), camera = new PerspectiveCamera(FOV, 1, .2, 3200), trash: { dispose(): void }[] = [], keep = <T extends { dispose(): void }>(item: T): T => { trash.push(item); return item; };
  scene.matrixWorldAutoUpdate = false; camera.matrixAutoUpdate = false;

  // —— 共用的参数 ——
  const { grid } = solid, maskPixels = new Uint8Array(grid.width * grid.height * 2), mask = keep(new DataTexture(maskPixels, grid.width, grid.height, RGFormat, UnsignedByteType));
  // 第二个通道标出东北灰模区：不亮窗灯，罩一层很淡的雾
  for (const { key, chunks } of solid.cells) maskPixels[key * 2 + 1] = chunks.every(({ zone }) => zone === 5) ? 255 : 0;
  mask.unpackAlignment = 1; mask.needsUpdate = true;
  const integers = (pixels: Uint8Array<ArrayBuffer>, width: number, height: number): DataTexture => { const texture = keep(new DataTexture(pixels, width, height, RGBAIntegerFormat, UnsignedByteType)); texture.internalFormat = 'RGBA8UI'; texture.needsUpdate = true; return texture; };
  const byId = new Uint8Array(TABLE * 4), byRow = new Uint8Array(TABLE * 4), idTable = integers(byId, TABLE, 1), rowTable = integers(byRow, TABLE, 1);
  const vec = (value: Vec3): Vector3 => new Vector3(...value), of = <T>(value: T): IUniform<T> => ({ value });
  let light: Light = lights[sky], lightFrom = light, lightTo = light, lightAt = -Infinity;
  const U = {
    way: of(vec(light.way).normalize()), sun: of(vec(light.sun)), sky: of(vec(light.sky)), bounce: of(vec(light.bounce)), lamp: of(vec(light.lamp)), zenith: of(vec(light.zenith)), horizon: of(vec(light.horizon)), halo: of(vec(light.halo)), table: of(vec(light.table)), rim: of(vec(light.rim)), cloud: of(light.cloud), dew: of(light.dew),
    tight: of(light.tight), haze: of(light.haze), windows: of(light.windows), glowing: of(light.glow), wet: of(light.wet), stars: of(light.stars), eye: of(new Vector3()), time: of(0),
    mask: of(mask), gridAt: of(new Vector2(grid.x, grid.z)), gridSize: of(new Vector2(grid.width, grid.height)), tints: of(Array.from({ length: 16 }, () => new Vector3(1, 1, 1)))
  };
  const shine = (): void => { for (const key of ['way', 'sun', 'sky', 'bounce', 'lamp', 'zenith', 'horizon', 'halo', 'table', 'rim'] as const) U[key].value.set(...light[key]); U.way.value.normalize(); U.tight.value = light.tight; U.haze.value = light.haze; U.windows.value = light.windows; U.glowing.value = light.glow; U.wet.value = light.wet; U.cloud.value = light.cloud; U.dew.value = light.dew; U.stars.value = light.stars; };
  const shader = (vertexShader: string, fragmentShader: string, more: Record<string, IUniform> = {}, rest: object = {}): RawShaderMaterial => keep(new RawShaderMaterial({ glslVersion: GLSL3, vertexShader, fragmentShader, uniforms: { ...U, ...more }, ...rest }));

  // —— 天和校园外面的平地 ——
  const triangle = keep(new BufferGeometry()); triangle.setAttribute('position', new BufferAttribute(new Float32Array(9), 3));
  const dome = { right: of(new Vector3()), up: of(new Vector3()), ahead: of(new Vector3()) };
  const add = (geometry: BufferGeometry, material: Material, order: number): Mesh => { const mesh = new Mesh(geometry, material); mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.renderOrder = order; scene.add(mesh); return mesh; };
  add(triangle, shader(skyVertex, skyFragment, dome, { depthTest: false, depthWrite: false }), -10);
  const plain = keep(new BufferGeometry()); plain.setAttribute('position', new BufferAttribute(new Float32Array([-3600, -61.6, -4400, -3600, -61.6, 3400, 4400, -61.6, -4400, 4400, -61.6, 3400]), 3)); plain.setIndex([0, 1, 2, 2, 1, 3]);
  const cast = shadeOf(pack), shadow = keep(new DataTexture(Uint8Array.from({ length: cast.tight.length * 2 }, (_, i) => (i & 1 ? cast.wide : cast.tight)[i >> 1]!), cast.width, cast.height, RGFormat, UnsignedByteType));
  shadow.unpackAlignment = 1; shadow.minFilter = shadow.magFilter = LinearFilter; shadow.needsUpdate = true;
  add(plain, shader(landVertex, landFragment, { shade: of(shadow), shadeBox: of(new Vector4(cast.x, cast.z, cast.width * cast.step, cast.height * cast.step)) }, { side: DoubleSide }), -5);

  // —— 镜头 ——
  const world: { terrain?: Terrain | undefined; readonly boxes: World['boxes'] } = { boxes: pack.boxes };
  // pose 是现在画的；want 是手想让它去的，每帧由 follow 平顺地跟过去；飞行时两个都听 flight 的
  let pose = overview, want = pose, tight = false, drift: Drift = STILL, flight: { to: Pose; path: (ms: number) => Pose; gone: number; span: number } | undefined, goal = first, touched = false, dirty = 3, pending = 0, spinning = false, dragging: 'turn' | 'move' = 'turn';
  const speed = { heading: 0, el: 0, x: 0, z: 0 };
  let size: Required<Frame> = { width: 1, height: 1, x: .5, y: .5 };
  const stir = (): void => { dirty = Math.max(dirty, 2); if (!document.hidden) again(); };

  // —— 材质表与动画 ——
  const materials = await listed.catch((error: unknown) => { stop.abort(); crew.close(); for (const one of trash) one.dispose(); renderer.dispose(); renderer.forceContextLoss(); canvas.remove(); throw error; });
  const lively = materials.materials.some(({ frames }) => frames.length > 1), paint = new Uint8Array(TABLE * 4);
  materials.materials.forEach(({ rgb }, row) => paint.set([...(rgb ?? [150, 150, 150]).slice(0, 3), 255], row * 4));
  materials.tints?.slice(0, 16).forEach((tint, i) => U.tints.value[i]!.set((tint >> 16 & 255) / 255, (tint >> 8 & 255) / 255, (tint & 255) / 255));
  /** 水面、灯笼、海晶灯按游戏里的节奏一格一格换；返回有没有哪一种换了 */
  const animate = (seconds: number, all = false): boolean => {
    let changed = all;
    materials.materials.forEach(({ id, name, array, frames }, row) => {
      if (!all && frames.length < 2) return;
      let at = 0;
      if (frames.length > 1 && !still) { let left = seconds * 20 % frames.reduce((sum, { ticks }) => sum + ticks, 0); while (left >= frames[at]!.ticks) left -= frames[at++]!.ticks; }
      const layer = frames[at]?.layer ?? 0;
      if (!all && byRow[row * 4 + 1] === layer) return;
      changed = true;
      for (const [table, slot] of [[byId, id], [byRow, row]] as const) if (slot < TABLE) table.set([Math.max(0, ARRAYS.indexOf(array as never)), layer, classOf(name), 255], slot * 4);
    });
    if (changed) idTable.needsUpdate = rowTable.needsUpdate = true;
    return changed;
  };
  animate(0, true);

  // —— 贴图：逐层逐级上传做好的像素，不让显卡自己缩，也不开各向异性：近看方块边缘才利落 ——
  const stacks: WebGLTexture[] = [];
  const stack = async (key: string): Promise<DataArrayTexture> => {
    const box = new DataArrayTexture(new Uint8Array(4), 1, 1, 1), info = materials.arrays[key];
    if (!info) { box.needsUpdate = true; return keep(box); }
    const levels = await Promise.all(info.levels.map(async ({ raw }) => { if (!raw) throw new Error('材质包缺原始像素'); const answer = await fetch(pack.url(raw), { signal: stop.signal, cache: 'force-cache' }); if (!answer.ok) throw new Error(`${answer.status} ${raw}`); return new Uint8Array(await answer.arrayBuffer()); }));
    if (closed) return box;
    const texture = gl.createTexture()!; stacks.push(texture);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, levels.length, gl.RGBA8, info.width, info.height, info.layers);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    levels.forEach((pixels, i) => { const { width, height } = info.levels[i]!; if (pixels.length !== width * height * info.layers * 4) throw new Error('材质像素数量不对'); gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, i, 0, 0, 0, width, height, info.layers, gl.RGBA, gl.UNSIGNED_BYTE, pixels); });
    for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.REPEAT]] as const) gl.texParameteri(gl.TEXTURE_2D_ARRAY, name, value);
    (renderer.properties.get(box) as { __webglTexture?: WebGLTexture }).__webglTexture = texture; // three 看到没有版本号的贴图，就直接用我们传好的这一份
    renderer.resetState();
    return box;
  };

  // —— 轻壳 ——
  const corners = new BufferAttribute(new Uint16Array([0, 1, 2, 2, 1, 3]), 1), drop = (geometry: BufferGeometry): void => { geometry.setIndex(null); geometry.dispose(); }; // 序号表是共用的，不跟着某一块一起删
  const raise = (shell: Shell): void => {
    const geometry = keep(new InstancedBufferGeometry()), data = new InstancedInterleavedBuffer(shell.quads, 8), part = (from: number): InterleavedBufferAttribute => Object.assign(new InterleavedBufferAttribute(data, 4, from), { gpuType: IntType });
    geometry.setAttribute('a', part(0)); geometry.setAttribute('b', part(4)); geometry.setIndex(corners); geometry.instanceCount = shell.count;
    data.onUpload(function (this: { array: unknown }) { this.array = null; } as never);
    const colours = keep(new DataTexture(paint, TABLE, 1, RGBAFormat, UnsignedByteType)); colours.needsUpdate = true;
    const atlas = integers(shell.atlas, shell.width, shell.height); atlas.onUpdate = () => { (atlas.image as { data: unknown }).data = null; atlas.onUpdate = null; };
    add(geometry, shader(shellVertex, shellFragment, { origin: of(new Vector3(...shell.origin)), atlas: of(atlas), ids: of(rowTable), paint: of(colours) }, { side: DoubleSide }), -1);
    world.terrain = shell.terrain;
  };

  // —— 高清块 ——
  const kinds: { quad: RawShaderMaterial; slant: RawShaderMaterial }[] = [];
  let mould: BufferAttribute | undefined; // 斜面的序号表：每四个点两个三角形，全部块共用一份，按需要的长度重做
  const mouldFor = (count: number): BufferAttribute => { if (!mould || mould.count < count * 6) { const n = Math.max(4096, 2 ** Math.ceil(Math.log2(count))), index = new Uint32Array(n * 6); for (let i = 0; i < n; i++) index.set([0, 1, 2, 0, 2, 3].map((k) => i * 4 + k), i * 6); mould = new BufferAttribute(index, 1); } return mould; };
  interface Block { readonly group: Bundle; readonly chunk: Chunk }
  const forget = function (this: { array: unknown }): void { this.array = null; } as never;
  const slanted = (slants: Slants): BufferGeometry => {
    const geometry = new BufferGeometry(), set = (name: string, array: Int16Array | Int8Array | Uint8Array | Uint16Array, width: number, normalized = false, whole = false): void => { const attribute = new BufferAttribute(array, width, normalized); if (whole) attribute.gpuType = IntType; attribute.onUpload(forget); geometry.setAttribute(name, attribute); };
    set('place', slants.place, 4); set('tuv', slants.uv, 2); set('normal', slants.normal, 4, true); set('light', slants.light, 4); set('tone', slants.tone, 4); set('tile', slants.tile, 2, false, true);
    geometry.setIndex(mouldFor(slants.count)); geometry.setDrawRange(0, slants.count * 6);
    return geometry;
  };
  const build = (chunk: Chunk, groups: readonly Group[]): Block => {
    const group = new Bundle(); group.matrixAutoUpdate = false;
    const put = (geometry: BufferGeometry, material: Material, kind: number, side = -1): void => { const mesh = new Mesh(geometry, material); mesh.position.set(...chunk.origin); mesh.updateMatrix(); mesh.matrixWorld.copy(mesh.matrix); mesh.matrixAutoUpdate = false; mesh.frustumCulled = false; mesh.renderOrder = kind; mesh.userData.side = side; group.add(mesh); };
    for (const { kind, quads, turns, slants } of groups) {
      const total = turns[6]!, data = total ? new InstancedInterleavedBuffer(quads, 4) : undefined;
      data?.onUpload(forget);
      const part = (from: number, to: number, side: number): void => { if (!data || to <= from) return; const geometry = new InstancedBufferGeometry(); geometry.setAttribute('a', new InterleavedBufferAttribute(data, 4, from * 4)); geometry.setIndex(corners); geometry.instanceCount = to - from; put(geometry, kinds[kind]!.quad, kind, side); };
      // 不透明的面按六个朝向分开：背对镜头的整段不画
      if (kind === 0) for (let side = 0; side < 6; side++) part(turns[side]!, turns[side + 1]!, side); else part(0, total, -1);
      if (slants) put(slanted(slants), kinds[kind]!.slant, kind);
    }
    group.visible = false;
    scene.add(group);
    return { group, chunk };
  };
  const pool = new Pool<readonly Block[]>(tier.budget, {
    load: async ({ chunks }, signal) => {
      const parts = await Promise.all(chunks.map((chunk) => crew.ask({ chunk: chunk.url }, signal)));
      stir();
      return parts.map((part, i) => build(chunks[i]!, 'groups' in part ? part.groups : []));
    },
    free: (blocks) => { for (const { group } of blocks) { scene.remove(group); for (const mesh of group.children) drop((mesh as Mesh).geometry); } },
    show: ({ key }, amount) => { maskPixels[key * 2] = Math.round(amount * 255); mask.needsUpdate = true; }
  }, host.reduced ? 0 : undefined);
  const frustum = new Frustum(), whole = new Matrix4(), box = new Box3(), sees = ({ min, max }: Pick<Cell, 'min' | 'max'>): boolean => frustum.intersectsBox(box.set(box.min.set(...min), box.max.set(...max)));
  let wanted: readonly Cell[] = [], ranked = 0;

  // —— 灯周围的光、游览路线 ——
  const glow = { grow: of(1), amount: of(0) };
  let lamps: 'none' | 'asked' | 'here' = 'none';
  const lightLamps = async (): Promise<void> => {
    if (lamps !== 'none' || still || lightTo.glow < 1) return;
    lamps = 'asked';
    try {
      const { items } = await (await fetch(solid.lamps, { signal: stop.signal, cache: 'force-cache' })).json() as { items: { at: Vec3 }[] };
      if (closed) return;
      const geometry = keep(new BufferGeometry()); geometry.setAttribute('position', new BufferAttribute(new Float32Array(items.flatMap(({ at }) => at)), 3));
      const points = new Points(geometry, shader(lampVertex, lampFragment, glow, { transparent: true, depthWrite: false, blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneFactor }));
      points.frustumCulled = false; points.matrixAutoUpdate = false; points.renderOrder = 8; scene.add(points); lamps = 'here'; stir();
    } catch { /* 灯晕可有可无 */ }
  };
  const trail = { colour: of(new Vector3(1, .72, .28)), walked: of(0) };
  let path: Mesh | undefined;
  const draw = (): void => {
    const points: number[] = [], along: number[] = [], index: number[] = [];
    let length = 0;
    walkPath.forEach(([x, z], i) => {
      const before = walkPath[i - 1] ?? walkPath[i]!, after = walkPath[i + 1] ?? walkPath[i]!, dx = after[0] - before[0], dz = after[1] - before[1], d = Math.hypot(dx, dz) || 1;
      if (i) length += Math.hypot(x - before[0], z - before[1]);
      const y = Math.max(GROUND, Math.min(-55, topAt(world.terrain, x, z))) + .35;
      for (const side of [-1, 1]) { points.push(x - dz / d * side * 1.3, y, z + dx / d * side * 1.3); along.push(length, side); }
      if (i) index.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2, i * 2 - 1, i * 2 + 1);
    });
    const geometry = keep(new BufferGeometry()); geometry.setAttribute('position', new BufferAttribute(new Float32Array(points), 3)); geometry.setAttribute('along', new BufferAttribute(new Float32Array(along), 2)); geometry.setIndex(index);
    path = add(geometry, shader(pathVertex, pathFragment, trail, { transparent: true, depthWrite: false, side: DoubleSide, blending: CustomBlending, blendSrc: SrcAlphaFactor }), 7);
  };

  // —— 去哪里 ——
  const fit = (one: Pose): Pose => { const { width, height } = size, inset = host.inset(), wide = (width - inset.left - inset.right) / Math.max(1, height - inset.top - inset.bottom); return { ...one, dist: one.dist * Math.max(1, Math.min(2.3, 1.25 / Math.max(.3, wide))) }; }; // 竖着的手机横向窄，站远一点才装得下
  /** 这一站前后的一小段路，机位要看得见它 */
  const trailNear = (at: number): readonly Vec3[] => { const { at: [x, z] } = walk[at]!, way = Math.sin(walk[at]!.heading * RAD); return [-4, 0, 6, 12, 18].map((d) => [x + way * d, GROUND + 1, z] as Vec3); };
  const poseFor = ({ item, near, stop: at, spot }: Goal): Pose => {
    if (at !== undefined) { const { at: [x, z], heading } = walk[at]!; return clearView([{ target: [x, GROUND + 1, z], dist: 44, heading, el: 26 }, { target: [x, GROUND + 1, z], dist: 30, heading, el: 32 }], trailNear(at), world); }
    if (spot?.x !== undefined && spot.z !== undefined) {
      if (spot.dist === undefined) return toPose({ x: spot.x, z: spot.z, scale: spot.scale ?? 2 }, size, world, spot.heading ?? 0);
      const roof = topAt(world.terrain, spot.x, spot.z);
      return settle({ target: [spot.x, spot.y ?? (roof > GROUND + 6 ? roof : GROUND + 4), spot.z], dist: spot.dist, heading: spot.heading ?? 0, el: spot.el ?? 40 }, world);
    }
    if (!item) return frameUp(overview, EDGE, size, host.inset());
    const own = buildings.find(({ no }) => no === item.no), shell = own && { min: [own.box[0], GROUND, own.box[2]] as Vec3, max: [own.box[1], GROUND + own.height, own.box[3]] as Vec3 };
    if (!near) return clearView([fit(item.far)], shell ? facesOf(shell) : [item.far.target], world, shell);
    if (item.near.target[1] < GROUND + 10) return clearView([item.near], [item.near.target], world); // 看的是地面上的院子
    if (!own || item.near.dist > 40) return clearView([item.near], shell ? facesOf(shell) : [item.near.target], world, shell);
    // 宿舍楼凑近看阳台：先看南面，南面被挡住就看北面；地图数据里另外登记过的机位也算上
    const [west, east, north, south] = own.box, y = item.near.target[1], x = item.near.target[0], close = pack.closeups[`b${String(own.no).padStart(2, '0')}`];
    const tries: Pose[] = [item.near, { ...item.near, target: [x, y, north], heading: 180 }, { ...item.near, target: [west + (east - west) * .25, y, south] }, ...(close?.other ? [{ target: close.target, heading: close.other.heading, dist: close.other.dist, el: close.other.el }] : [])];
    const wall = (z: number): Vec3[] => [-8, 0, 8].flatMap((dx) => [-5, 4].map((dy) => [x + dx, y + dy, z] as Vec3)), front = clearView(tries, wall(south), world, shell, [0, 15, -15], [0, 6, 12]), back = clearView([tries[1]!], wall(north), world, shell, [0, 15, -15], [0, 6, 12]);
    const share = (one: Pose, z: number): number => wall(z).filter((point) => sightly(eyeOf(one), point, world, shell)).length;
    return share(back, north) > share(front, south) ? back : front;
  };
  const calm = (): void => { speed.heading = speed.el = speed.x = speed.z = 0; };
  const flyTo = (to: Pose, span: number): void => { calm(); flight = { to, path: flightTo(pose, to, span, world, drift), gone: 0, span }; };
  const jump = (to: Pose): void => { flight = undefined; pose = want = to; tight = false; drift = STILL; };
  const go = (next: Goal, now = false): void => {
    goal = next; calm();
    const to = poseFor(next), far = Math.hypot(to.target[0] - pose.target[0], to.target[2] - pose.target[2]);
    if (now || host.reduced) jump(to); else flyTo(to, 750 + Math.min(900, far * 1.6));
    stir();
  };
  /** 手动走动：只改想去的地方，墙和地面由 follow 管 */
  const nudge = (change: Partial<Pose>): void => { if (flight) { flight = undefined; want = pose; } want = tidy({ ...want, ...change }); };
  /** 手势从哪里算起：想去的地方，不是还在路上的画面，来回才对得上；正在飞、被墙推近着，就从画面算 */
  const base = (): Pose => (flight ? pose : tight ? { ...want, dist: Math.min(want.dist, pose.dist) } : want);
  const swing = (dx: number, dy: number): void => { const { heading, el } = swung(base(), dx, dy); nudge({ heading, el }); };
  const shift = (dx: number, dy: number): void => nudge({ target: panned(base(), size.height, dx, dy).target });
  const land = (x: number, y: number): Vec3 | undefined => { // 点在地面、楼顶哪一格
    const { from, to } = rayAt(pose, size, x, y);
    for (let t = 2, last = 2; t < 1800; last = t, t += Math.max(1, t * .012)) {
      const at = (d: number): Vec3 => [from[0] + to[0] * d, from[1] + to[1] * d, from[2] + to[2] * d], [px, py, pz] = at(t);
      if (py <= Math.max(GROUND, topAt(world.terrain, px, pz))) { const [qx, , qz] = at((last + t) / 2); return [qx, Math.max(GROUND, topAt(world.terrain, qx, qz)), qz]; }
    }
    return undefined;
  };
  const pickAt = (x: number, y: number): string | undefined => {
    const line = rayAt(pose, size, x, y);
    let best = Infinity, no = 0;
    for (const item of buildings) { const [west, east, north, south] = item.box, at = hitBox(line, [west, GROUND, north], [east, GROUND + item.height, south]); if (at < best) { best = at; no = item.no; } }
    const hit = land(x, y), before = hit && Math.hypot(...[0, 1, 2].map((k) => hit[k]! - line.from[k]!)) / Math.hypot(...line.to) < best - 24; // 前面有别的挡着，点中的就不是后面那栋
    if (no && !before) return mapItems.find((item) => item.no === no)?.id; // 没有名称的那栋：挡住后面的，但点了没有反应
    if (!hit) return undefined;
    const id = targetAt(hit[0], hit[2]);
    return itemOf(id)?.id ?? (inNorthEast(hit[0], hit[2]) ? 'northeast' : undefined);
  };
  const inNorthEast = (x: number, z: number): boolean => { const key = Math.floor((z - grid.z) / 32) * grid.width + Math.floor((x - grid.x) / 32); return maskPixels[key * 2 + 1] === 255; };
  const grabbed = (): void => { touched = true; flight = undefined; spinning = false; calm(); want = { ...pose, dist: tight ? want.dist : pose.dist }; }; // 被墙推近过的，还记着原来多远
  const unlisten = listen(frame, {
    start: grabbed,
    drag(dx, dy, { other }) {
      if ((dragging === 'turn') !== other) swing(dx, dy); else shift(dx, dy);
      stir();
    },
    pinch(factor, turned, dx, dy, x, y) {
      // 移一半、缩放、再移一半：手指原路退回时，每一步正好倒过来
      const half = (): void => { if (dragging === 'turn') shift(dx / 2, dy / 2); else { swing(0, dy / 2); nudge({ heading: want.heading - turned / 2 }); } };
      half(); closer(factor, x - dx / 2, y - dy / 2); half(); stir();
    },
    wheel(factor, x, y) { touched = true; spinning = false; closer(factor, x, y); stir(); },
    tap(x, y) { host.onPick(pickAt(x, y)); },
    twice(x, y) { const at = land(x, y); if (!at) return; goal = {}; const to = settle({ ...pose, target: [at[0], Math.max(GROUND + 2, at[1]), at[2]], dist: Math.max(24, pose.dist * .5) }, world); if (host.reduced) jump(to); else flyTo(to, 700); stir(); },
    end(vx, vy, { other }) {
      if (host.reduced) return;
      const turning = (dragging === 'turn') !== other, from = base(), [x, y] = coast(vx, vy, turning ? FLING.turn : FLING.move);
      if (turning) { const to = swung(from, x, y); speed.heading = to.heading - from.heading; speed.el = to.el - from.el; } else { const { target } = panned(from, size.height, x, y); speed.x = target[0] - from.target[0]; speed.z = target[2] - from.target[2]; }
      stir();
    }
  });
  /** 缩放：屏幕上 (x, y) 那一处不动；不给就朝画面正中。被墙推近着再拉远，从原来的远近算 */
  function closer(factor: number, x?: number, y?: number): void {
    if (Math.abs(factor - 1) < 1e-9) return;
    const from = factor < 1 && !flight ? want : base();
    const to = zoomed(from, factor, x === undefined || y === undefined ? undefined : pivotAt(from, size, x, y, world.terrain)); tight = false; nudge({ dist: to.dist, target: to.target });
  }

  // —— 每一帧 ——
  let last = 0, slow = 0, density = tier.density, thinner = false, tickAt = 0, clock = 0, ready = false, dying = false, rankedAt: Vec3 = [0, 1e6, 0];
  const frameTimes: number[] = [];
  /** 下一帧只排一次：同一帧里排了两次，就会有两条循环一直各画各的，越画越慢 */
  const again = (): void => { if (!pending && !closed) pending = requestAnimationFrame(tick); };
  function tick(time: number): void {
    pending = 0;
    if (closed || document.hidden) return;
    const gone = Math.min(50, last ? time - last : 16), was = pose; let moving = false; // 卡了一下也只当过了 50 毫秒，不一步跳到后面去
    last = clock = time;
    if (thinner) { thinner = false; density = Math.max(1, density * .8); fitCanvas(); } // 改画布大小会清空画面，所以放在画之前
    if (flight) {
      flight.gone += gone;
      pose = flight.path(flight.gone);
      if (flight.gone >= flight.span) { pose = want = flight.to; tight = false; flight = undefined; }
      moving = true;
    } else {
      if (Math.abs(speed.heading) + Math.abs(speed.el) + Math.abs(speed.x) + Math.abs(speed.z) > .0015) {
        nudge({ heading: want.heading + speed.heading * gone, el: want.el + speed.el * gone, target: [want.target[0] + speed.x * gone, want.target[1], want.target[2] + speed.z * gone] });
        const fade = Math.exp(-gone / GLIDE); speed.heading *= fade; speed.el *= fade; speed.x *= fade; speed.z *= fade; moving = true;
      }
      if (spinning) { nudge({ heading: want.heading + gone * .008, ...(tight && { el: want.el + gone * .012 }) }); moving = true; } // 绕到墙边就抬高一点
      ({ pose, want, tight } = follow({ pose, want, tight }, host.reduced ? Infinity : gone, world));
      if (eyeGap(pose, was) > 1e-4 || pose.heading !== was.heading || pose.el !== was.el) moving = true;
    }
    drift = pose === was ? STILL : driftOf(was, pose, gone);
    if (light !== lightTo) { light = mixLight(lightFrom, lightTo, ease(Math.min(1, (time - lightAt) / 900))); shine(); moving = true; }
    if (moving) dirty = Math.max(dirty, 1);
    if (!still && ready && lively && time - tickAt > 48) { tickAt = time; if (animate(time / 1e3)) dirty = Math.max(dirty, 1); }
    if (!host.still()) { const aim = middle(size.width, size.height), k = host.reduced ? 1 : 1 - Math.exp(-gone / 110); if (Math.hypot(aim.x - size.x, aim.y - size.y) > .5) { size = { ...size, x: size.x + (aim.x - size.x) * k, y: size.y + (aim.y - size.y) * k }; dirty = Math.max(dirty, 2); } }
    look();
    if (kinds.length) {
      // 高清块按要去的地方排，隔一小段路才重排一次；在原地转头不重排，免得边转边装卸
      const there = flight && flight.gone > flight.span * .3 ? flight.to : pose, eye = eyeOf(there), away = Math.hypot(...eye.map((v, k) => v - rankedAt[k]!));
      if (moving ? time - ranked > 120 && away > 6 + there.dist * .12 : time - ranked > 400) { ranked = time; rankedAt = eye; wanted = rank(solid.cells, eye, sees, pool.has, tier.reach, there); }
      if (pool.step(wanted, time)) { dirty = Math.max(dirty, 2); moving = true; }
      if (gauge) canvas.dataset.pool = [pool.used, pool.peak, pool.budget].map((bytes) => (bytes / 2 ** 20).toFixed(2)).join(' / '); // 排查时看：现在占的、最多占过的、上限（MiB）
    }
    if (dirty > 0) {
      dirty--; draw3d();
      if (moving) { frameTimes.push(gone); if (frameTimes.length >= 45) { const mean = frameTimes.reduce((a, b) => a + b) / frameTimes.length; frameTimes.length = 0; slow = mean > 30 ? slow + 1 : 0; if (slow >= 2 && density > 1) { slow = 0; thinner = true; dirty = Math.max(dirty, 1); } } } else frameTimes.length = 0; // 一直跟不上就少画些像素，下一帧开头再换
      if (path) dirty = still ? dirty : Math.max(dirty, 1);
    }
    const busy = moving || dirty > 0 || pool.loading > 0;
    if (!busy) last = 0;
    if (busy || (!still && ready && lively)) again();
    else if (pool.failed) setTimeout(stir, 1500); // 没取到的块隔一会儿再试
  }
  /** 把镜头摆到 pose 那里 */
  function look(): void {
    camera.near = Math.max(.5, Math.min(3, pose.dist * .012)); // 眼睛离墙和地面至少一格多，近裁面放到半格，远处贴在一起的面才分得出前后
    camera.matrix.fromArray(cameraMatrix(pose)); camera.matrixWorld.copy(camera.matrix); camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    camera.setViewOffset(size.width, size.height, size.width / 2 - size.x, size.height / 2 - size.y, size.width, size.height);
    frustum.setFromProjectionMatrix(whole.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  }
  function draw3d(): void {
    const h = Math.tan(FOV / 2 * RAD), e = camera.matrixWorld.elements, eye = eyeOf(pose);
    dome.right.value.set(e[0]!, e[1]!, e[2]!).multiplyScalar(h * camera.aspect); dome.up.value.set(e[4]!, e[5]!, e[6]!).multiplyScalar(h); dome.ahead.value.set(...ahead(pose)).addScaledVector(dome.right.value, 1 - size.x * 2 / size.width).addScaledVector(dome.up.value, size.y * 2 / size.height - 1);
    U.eye.value.set(...eye); U.time.value = still ? 0 : clock / 1e3 % 1000;
    glow.grow.value = canvas.height / h; glow.amount.value = Math.max(0, Math.min(1, light.glow - .4));
    for (const { item, amount } of pool.items) for (const { group, chunk } of item) {
      group.visible = amount > 0 && sees(chunk);
      if (group.visible) for (const mesh of group.children) { const side = mesh.userData.side as number; if (side >= 0) { const k = side >> 1; mesh.visible = side & 1 ? eye[k]! > chunk.min[k]! : eye[k]! < chunk.max[k]!; } }
    }
    renderer.clear(); renderer.render(scene, camera);
    host.onMove();
  }
  /** 没被面板挡住的那块的正中 */
  const middle = (width: number, height: number): { x: number; y: number } => { const { left, right, top, bottom } = host.inset(); return { x: (left + width - right) / 2, y: (top + height - bottom) / 2 }; };
  function fitCanvas(): void { renderer.setPixelRatio(density); renderer.setSize(size.width, size.height, false); camera.aspect = size.width / size.height; }
  function resize(): void {
    const width = Math.max(1, frame.clientWidth), height = Math.max(1, frame.clientHeight);
    if (size.width === width && size.height === height) { stir(); return; } // 大小没变就别碰画布：一碰就清空
    size = { width, height, ...middle(width, height) };
    fitCanvas(); look();
    if (ready) draw3d(); // 画布刚被清空，这一帧马上补画，不露出底色
    dirty = 2; stir();
  }
  const wake = (): void => { last = 0; stir(); };
  document.addEventListener('visibilitychange', wake, { signal: stop.signal });
  const close = (): void => {
    if (closed) return;
    closed = true; cancelAnimationFrame(pending); stop.abort(); unlisten(); pool.close(); crew.close();
    for (const one of trash) one.dispose();
    for (const texture of stacks) gl.deleteTexture(texture);
    renderer.dispose();
    if (!dying) renderer.forceContextLoss(); // 马上把显存还回去，不等浏览器回收
    canvas.remove(); world.terrain = undefined;
  };
  canvas.addEventListener('webglcontextlost', (event) => { event.preventDefault(); if (closed) return; dying = true; close(); host.onLost(); }, { signal: stop.signal });

  try {
    resize(); shine(); go(first, true);
    const layers = Promise.all(ARRAYS.map(stack));
    layers.catch(() => undefined);
    const answer = await parts;
    if (closed) throw new DOMException('取消', 'AbortError');
    if ('shell' in answer) raise(answer.shell);
    if (!touched) go(goal, true); // 有了高度图，再把机位校准一次
    ready = true; dirty = 3; stir(); host.onReady();
    void lightLamps();
    layers.then(async (stacked) => {
      if (closed) return;
      const [t16, t64, t32] = stacked.map((texture) => of(texture)) as [IUniform, IUniform, IUniform];
      const made: typeof kinds = [], trial = new Bundle(), blank = keep(new BufferGeometry()); blank.setAttribute('position', new BufferAttribute(new Float32Array(9), 3));
      for (let kind = 0; kind < 4; kind++) {
        const rest = { side: kind ? DoubleSide : FrontSide, transparent: kind > 1, depthWrite: kind < 2 }, fragment = blockFragment(kind);
        made.push({ quad: shader(quadVertex, fragment, { t16, t64, t32, ids: of(rowTable) }, rest), slant: shader(slantVertex, fragment, { t16, t64, t32, ids: of(idTable) }, rest) });
        trial.add(new Mesh(blank, made[kind]!.quad), new Mesh(blank, made[kind]!.slant));
      }
      await renderer.compileAsync(trial, camera, scene); // 着色器先在后台编译好，第一片高清块露面时画面才不会顿一下
      if (closed) return;
      kinds.push(...made);
      stir();
    }, (error: unknown) => { if (!closed) console.info('高清块没有接上，先看轻壳。', error); });
  } catch (error) { close(); throw error; }

  return {
    view: '3d', go, resize, close,
    where: () => { const { target: [x, y, z], dist, heading, el } = flight?.to ?? pose; return { x, y, z, dist, heading, el }; },
    at: (point) => { const at = onScreen(pose, size, point); return at && { ...at, behind: pose.dist < 460 && !sightly(eyeOf(pose), point, world, undefined, false) }; },
    zoom(by) { touched = true; closer(Math.exp(by * .45)); stir(); },
    heading: () => pose.heading,
    turn(by) { touched = true; spinning = false; calm(); if (Math.abs(by) < 30 || host.reduced) nudge({ heading: want.heading + by }); else flyTo(facing({ ...pose, heading: pose.heading + by }, world), 420); stir(); },
    move(x, y) { touched = true; spinning = false; calm(); shift(x, y); stir(); },
    drag(kind) { dragging = kind; },
    spin(on) { spinning = on; if (flight) { flight = undefined; want = pose; } stir(); return spinning; },
    sky(id, now = false) { lightFrom = light; lightTo = lights[id]; lightAt = now || host.reduced ? -Infinity : performance.now(); void lightLamps(); stir(); },
    walk(at) {
      if (at === undefined) { if (path) { scene.remove(path); path = undefined; } } else { if (!path) draw(); trail.walked.value = Math.max(6, walked(walk[at]!.at)); }
      stir();
    },
    mark() { /* 选中的楼由名称牌标出来 */ }
  };
}
