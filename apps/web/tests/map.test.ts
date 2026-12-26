import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { namedBuildings } from '../src/lib/buildings';
import { buildings } from '../src/lib/massing';
import { places, singles, targets, walk, walkPath, walked } from '../src/lib/campus';
import { across, fromSandbox } from '../src/lib/map/carry';
import { cellsOf, gridOf, MapMissing, readPack, toPixel, toWorld, weigh, type Cell, type Chunk } from '../src/lib/map/data';
import { houseOf, itemAt, markAt, outlineOf, sound, type Mask } from '../src/lib/map/hit';
import { pickTags } from '../src/lib/map/labels';
import { lights, mixLight } from '../src/lib/map/light';
import { linkTo, readSpot, writeSpot } from '../src/lib/map/link';
import { ahead, blocked, clearView, coast, distFor, eyeOf, FLING, frameUp, GLIDE, inLeaves, follow, cameraMatrix, eyeGap, flightTo, driftOf, facing, onScreen, PAD, panned, pivotAt, rayAt, sees, settle, swung, tidy, toPlane, toPose, zoomed, type Rig, type Terrain, type World } from '../src/lib/map/orbit';
import { areaItems, buildingItems, findItems, GROUND, idOf, itemOf, mapItems, placeItems, reading, type Pose } from '../src/lib/map/places';
import { fitTo, keepIn, layAt, NONE, project, shrink, strike, tilesIn, toBlock, toScreen, TOP, unproject, zoomAt, type Matrix } from '../src/lib/map/plane';
import { gap, Pool, rank } from '../src/lib/map/pool';
import { shadeOf } from '../src/lib/map/table';
import { tierFor, type Device } from '../src/lib/map/tier';
import { skyIds } from '../src/lib/sky';
import { crispAt, levelFor, Shelf, slantArt } from '../src/scripts/map/art';
import { readChunk, readShell } from '../src/scripts/map/decode';
import { listen } from '../src/scripts/map/gesture';
import { flatPick, inOutline, northEastOutline, pathTo } from '../src/scripts/map/flat';
import { classOf } from '../src/scripts/map/solid';

const src = (path: string): string => readFileSync(resolve(process.cwd(), 'src', path), 'utf8');
const near = (a: number, b: number, off = .01): void => expect(Math.abs(a - b), `${a} ≈ ${b}`).toBeLessThan(off);

describe('地图网址', () => {
  it('写出去再读回来是同一个地方', () => {
    for (const spot of [{ spot: 'plaza' }, { stop: 2 }, { x: 436, z: -430, scale: 1.5 }, { spot: 'b9', x: 10.5, z: -20.5, y: -45, dist: 180, heading: 90, el: 35 }]) expect(readSpot(writeSpot(spot))).toEqual(spot);
    expect(linkTo('3d', { spot: 'canteen' })).toBe('/campus-maps/3d/#spot=canteen');
    expect(linkTo('2d')).toBe('/campus-maps/2d/');
    expect(readSpot('#route')).toEqual({ stop: 0 }); expect(readSpot('#spot-plaza')).toEqual({ spot: 'plaza' });
  });
  it('认得以前 3D 地图的链接：弧度换成度，俯仰从正上方算起', () => {
    const spot = readSpot('#campus:392:-59:-409:26:1.5708:1.2217:0:0:perspective')!;
    expect([spot.x, spot.y, spot.z, spot.dist]).toEqual([392, -59, -409, 26]);
    near(spot.heading!, 90, .1); near(spot.el!, 20, .1);
  });
  it('认得以前 2D 地图的链接：第 3 级是一格一个像素，每级差一倍', () => {
    expect(readSpot('#minecraft_overworld;flat;436,64,-430;3')).toEqual({ x: 436, z: -430, scale: 1 });
    expect(readSpot('#campus;flat;436,-60,-430;5')).toEqual({ x: 436, z: -430, scale: 4 });
  });
  it('乱写的地址不报错，超出校园的坐标拉回来', () => {
    for (const hash of ['', '#', '#%E0%A4%A', '#a:b:c:d:e:f:g', '#x;y;z', '#x=1', '#nothing', '#x=NaN&z=1']) expect(readSpot(hash), hash).toBeNull();
    const far = readSpot('#x=99999&z=-99999&e=500&d=9e9')!;
    expect(far.x).toBeLessThan(1100); expect(far.z).toBeGreaterThan(-1100); expect(far.el).toBeLessThan(90); expect(far.dist).toBeLessThanOrEqual(2000);
  });
});

describe('能找到的地方', () => {
  it('十五栋楼、八处地点、一片在建区；没有登记名称的那栋哪里都找不到', () => {
    const nameless = buildings.filter(({ name }) => !name).map(({ no }) => no);
    expect(nameless).toEqual([12]);
    expect(buildingItems).toHaveLength(15); expect(placeItems).toHaveLength(8); expect(areaItems).toHaveLength(1);
    expect(mapItems.some(({ no }) => no !== undefined && nameless.includes(no))).toBe(false);
    expect(mapItems.every(({ name }) => name.length > 1)).toBe(true); expect(new Set(mapItems.map(({ id }) => id)).size).toBe(mapItems.length);
    expect(itemOf('b12')).toBeUndefined();
    const { box: [west, east, north, south] } = buildings.find(({ no }) => no === 12)!;
    expect(flatPick((west + east) / 2, (north + south) / 2)).not.toBe('b12'); expect(mapItems.map(({ id }) => id)).not.toContain('b12');
    for (const text of ['12', '12号楼', '十二']) expect(findItems(text), text).toEqual([]);
  });
  it('三食堂、罗山 1–3 号楼都有，02 叫南校区操场', () => {
    const names = mapItems.map(({ name }) => name);
    for (const name of ['三食堂', '罗山1号楼', '罗山2号楼', '罗山3号楼', '南校区操场']) expect(names).toContain(name);
    expect(names.some((name) => name.includes('田径场'))).toBe(false);
  });
  it('沙盘里点得到的每一处，地图上都用同一个编号', () => { for (const { id, name } of targets) expect(itemOf(id)?.name, id).toBe(name); expect(targets).toHaveLength(places.length + singles.length); for (const { no, name } of namedBuildings) expect(itemOf(idOf(no))?.name).toBe(name); });
  it('汉字、拼音、首字母都能找，没有读不出的字', () => {
    for (const { name } of mapItems) { expect([...reading(name).full].length, name).toBeGreaterThan(1); for (const char of name) if (/[\u4e00-\u9fff]/.test(char)) expect(reading(char).full, char).not.toBe(''); }
    expect(findItems('三食堂')[0]!.name).toBe('三食堂'); expect(findItems('sst')[0]!.name).toBe('三食堂'); expect(findItems('bowen')[0]!.name).toContain('博闻');
    expect(findItems('ls').map(({ name }) => name).slice(0, 3).every((name) => name.startsWith('罗山'))).toBe(true);
    expect(findItems('超豪4')[0]!.name).toBe('超豪4号楼'); expect(findItems('')).toBe(mapItems); expect(findItems('食堂在哪里呀')).toEqual([]);
  });
  it('宿舍楼凑近看的是楼身中段的阳台', () => {
    const tall = buildings.filter(({ height, name }) => height > 60 && name);
    expect(tall).toHaveLength(10);
    for (const { no, height } of tall) { const up = (itemOf(idOf(no))!.near.target[1] - GROUND) / height; expect(up).toBeGreaterThanOrEqual(.45); expect(up).toBeLessThanOrEqual(.65); }
  });
  it('点平面图：楼、地点、在建区分得清，空地什么都不是', () => {
    expect(flatPick(180, -335)).toBe('canteen'); expect(flatPick(660, -735)).toBe('northeast'); expect(flatPick(-200, 60)).toBeUndefined();
    expect(inOutline(440, -430)).toBe(false); expect(northEastOutline.every(([x]) => x > 320)).toBe(true);
  });
});

describe('2D 取景', () => {
  const frame = { width: 1000, height: 600 }, view = { x: 100, z: -200, scale: 2 }, flat = { origin: [-178, -956] as const, density: 2, tile: 512, width: 2364, height: 1940 };
  it('方块和像素互相换算，来回不走样', () => {
    for (const [x, z] of [[-178, -956], [0, 0], [436.5, -430.25]] as const) { const [u, v] = toPixel(flat, x, z); expect(toWorld(flat, u, v)).toEqual([x, z]); const at = toScreen(view, frame, x, z), back = toBlock(view, frame, at.x, at.y); near(back.x, x); near(back.z, z); }
  });
  it('缩放时手指下面那一格不动，到头就停', () => {
    const before = toBlock(view, frame, 700, 100), next = zoomAt(view, frame, 3, 700, 100, [.3, 12]), after = toBlock(next, frame, 700, 100);
    near(before.x, after.x); near(before.z, after.z); expect(zoomAt(view, frame, 99, 0, 0, [.3, 12]).scale).toBe(12);
  });
  it('取景让开面板，拖不出地图', () => {
    const plane = fitTo(frame, { ...NONE, left: 400 }, 50, -50, 100, 100), at = toScreen(plane, frame, 50, -50);
    near(at.x, 700); near(at.y, 300); expect(keepIn({ x: 9999, z: -9999, scale: 1 }, flat)).toEqual({ x: 1004, z: -956, scale: 1 });
  });
  it('只挑画面里、清单里列出来的分块，中间的在前', () => {
    const tiles = [0, 1, 2, 3].flatMap((x) => [0, 1, 3].map((z) => ({ x, z, url: `${x}-${z}` }))), seen = tilesIn(tiles, flat, { x: 206, z: -572, scale: 2 }, { width: 600, height: 600 });
    expect(seen.map(({ url }) => url)).toContain('1-1'); expect(seen.length).toBeLessThan(tiles.length); expect(seen.every((tile) => tiles.includes(tile))).toBe(true);
  });
  it('游览路线走到哪里就画到哪里', () => {
    for (const { at } of walk) { const path = pathTo(walked(at)), [x, z] = path.at(-1)!; expect(Math.hypot(x - at[0], z - at[1])).toBeLessThan(8); }
    expect(pathTo(1e6)).toEqual(walkPath); expect(pathTo(0)).toEqual([walkPath[0]]);
  });
});

/** 一块 200×200 的平地，中间一栋 40 格高的楼，西边一排树 */
const field = (): { terrain: Terrain; world: World } => {
  const width = 200, height = 200, top = new Int16Array(width * height).fill(-60), crown = new Int16Array(width * height).fill(-99), skirt = new Int16Array(width * height).fill(99);
  for (let z = 80; z < 120; z++) for (let x = 80; x < 120; x++) top[z * width + x] = -20;
  for (let z = 0; z < 200; z++) for (let x = 30; x < 40; x++) { crown[z * width + x] = -45; skirt[z * width + x] = -55; }
  const terrain = { x: 0, z: 0, width, height, top, crown, skirt };
  return { terrain, world: { terrain, boxes: [{ min: [80, -60, 80], max: [120, -20, 120] }] } };
};
describe('3D 镜头', () => {
  const pose: Pose = { target: [100, -40, 122], dist: 80, heading: 0, el: 10 }, frame = { width: 1000, height: 600 };
  it('朝向：0 看北，90 看东；看着的点在画面正中', () => {
    const north = ahead({ heading: 0, el: 0 }), east = ahead({ heading: 90, el: 0 }); near(north[2], -1); near(east[0], 1);
    const at = onScreen(pose, frame, pose.target)!; near(at.x, 500); near(at.y, 300); near(at.far, 80);
    expect(onScreen(pose, frame, [100, -40, 400])).toBeNull();
    const line = rayAt(pose, frame, 700, 200), p = onScreen(pose, frame, [0, 1, 2].map((k) => line.from[k]! + line.to[k]! * 30) as unknown as typeof line.from)!; near(p.x, 700, .1); near(p.y, 200, .1);
  });
  it('2D 和 3D 互换：注视点不变，画面里装下的范围差不多大', () => {
    const plane = toPlane(pose, frame), back = toPose(plane, frame, { boxes: [] }, 0);
    expect([plane.x, plane.z]).toEqual([100, 122]); near(back.dist, pose.dist, .5); near(distFor(frame.height / plane.scale), pose.dist, .5);
    expect(across({ x: 100, z: 122, y: -40, dist: 80, heading: 30, el: 10 }, '2d', 600)).toEqual({ ...plane, y: -40 });
    expect(across({ x: 1, z: 2, scale: 3 }, '3d', 600)).toEqual({ x: 1, z: 2, scale: 3 }); expect(across({ spot: 'plaza' }, '3d', 600)).toEqual({});
  });
  it('2D 停在楼上换到 3D：看着楼顶，镜头在楼外面、在屋顶以上', () => {
    const { world } = field();
    for (const one of [world, { boxes: world.boxes }]) { const next = toPose({ x: 100, z: 100, scale: 8 }, frame, one), eye = eyeOf(next); expect(next.target[1]).toBe(-20); expect(blocked(eye, one.terrain, one.boxes)).toBe(false); }
  });
  it('不穿墙、不钻地：离墙至少留一段，撞上就贴着滑或者停下', () => {
    const { world, terrain } = field(); let one: Pose = { target: [100, -40, 122], dist: 40, heading: 0, el: 5 };
    expect(blocked([100, -30, 121], terrain, [])).toBe(true); expect(blocked([100, -30, 120 + PAD + 1.5], terrain, [])).toBe(false); expect(blocked([10, -59.5, 10], terrain, [])).toBe(true);
    for (let i = 0; i < 400; i++) { one = follow({ pose: one, want: { ...one, dist: one.dist * .97, target: [one.target[0], one.target[1], one.target[2] - .6], heading: one.heading + (i % 7) }, tight: false }, 16, world).pose; expect(blocked(eyeOf(one), terrain, world.boxes)).toBe(false); }
    expect(blocked(eyeOf(settle({ target: [100, -40, 100], dist: 10, heading: 0, el: 10 }, world)), terrain, [])).toBe(false);
  });
  it('站在院子里能转满一圈，碰到墙就靠近一点接着转', () => {
    const { world, terrain } = field(); terrain.top.fill(-60); for (let z = 50; z < 90; z++) for (let x = 80; x < 120; x++) if (z < 58 || z >= 82 || x < 84 || x >= 116) terrain.top[z * 200 + x] = -20;
    // 院子 32×24，镜头离正中 13 格：朝南北时放不下，要靠近才转得过去。每帧转 5 度，眼睛每帧最多动一两格，不会一下跳到墙的另一边
    const start: Pose = { target: [100, -55, 70], dist: 13, heading: 90, el: 6 }; expect(blocked(eyeOf(start), terrain, [])).toBe(false);
    let rig: Rig = { pose: start, want: start, tight: false }, turned = 0, shortest = 13;
    for (let i = 0; i < 90; i++) { const next = follow({ ...rig, want: { ...rig.want, heading: rig.want.heading + 5 } }, 16, world); turned += ((next.pose.heading - rig.pose.heading + 540) % 360) - 180; expect(eyeGap(next.pose, rig.pose)).toBeLessThan(2.4); expect(blocked(eyeOf(next.pose), terrain, [])).toBe(false); rig = next; shortest = Math.min(shortest, rig.pose.dist); }
    expect(turned).toBeGreaterThan(400); expect(shortest).toBeLessThan(11.5);
    for (let i = 0; i < 400; i++) rig = follow({ ...rig, want: { ...rig.want, heading: 90 } }, 16, world); expect(rig.pose.dist).toBeGreaterThan(12.5); // 离开墙以后退回原来的远近
    let still = rig; for (let i = 0; i < 20; i++) still = follow(still, 16, world); expect(eyeGap(still.pose, rig.pose)).toBeLessThan(.02); // 停下就真的停住
    expect(itemOf('b4')!.near.target[1]).toBeLessThan(GROUND + 10);
  });
  it('镜头的矩阵只由机位决定：每帧转多快，画面正中都还是看着的那一点', () => {
    for (const one of [pose, { ...pose, heading: 97, el: 41 }, { ...pose, dist: 720, heading: 251, el: 36 }]) {
      const m = cameraMatrix(one), eye = eyeOf(one), way = ahead(one); [0, 1, 2].forEach((k) => { near(m[12 + k]!, eye[k]!); near(-m[8 + k]!, way[k]!); });
      const col = (i: number): number[] => [m[i * 4]!, m[i * 4 + 1]!, m[i * 4 + 2]!], dot = (a: number[], b: number[]): number => a.reduce((sum, v, k) => sum + v * b[k]!, 0);
      for (const [i, j] of [[0, 1], [1, 2], [0, 2]] as const) near(dot(col(i), col(j)), 0); for (const i of [0, 1, 2]) near(dot(col(i), col(i)), 1); expect(m[5]).toBeGreaterThan(0);
    }
    expect(src('scripts/map/solid.ts')).not.toMatch(/\.lookAt\(/); // three 的 lookAt 用的是上一帧的位置，拖动时视线会甩出去几十度
  });
  it('飞过去：两头分毫不差，路上有楼就从楼顶过；半路改主意，速度接得上', () => {
    const { world, terrain } = field(), from: Pose = { target: [100, -50, 40], dist: 24, heading: 0, el: 20 }, to: Pose = { target: [100, -50, 170], dist: 24, heading: 0, el: 20 }, path = flightTo(from, to, 900, world);
    expect(path(0)).toEqual(from); expect(path(900)).toEqual(to); let high = -99, last = path(0);
    for (let ms = 10; ms <= 900; ms += 10) { const one = path(ms), eye = eyeOf(one); expect(blocked(eye, terrain, world.boxes), `第 ${ms} 毫秒`).toBe(false); expect(eyeGap(one, last)).toBeLessThan(6); high = Math.max(high, eye[1]); last = one; }
    expect(high).toBeGreaterThan(-20);
    const speed = driftOf(path(400), path(410), 10), turned = flightTo(path(410), { ...from, target: [20, -50, 40] }, 900, { boxes: [] }, speed), before = eyeGap(path(400), path(410)), after = eyeGap(turned(0), turned(10));
    expect(after / before).toBeGreaterThan(.7); expect(after / before).toBeLessThan(1.3);
  });
  it('换个朝向：院子里就靠近一点，不穿墙', () => { const { world, terrain } = field(); for (let z = 88; z < 112; z++) for (let x = 84; x < 116; x++) terrain.top[z * 200 + x] = -60; const one = facing({ target: [100, -55, 100], dist: 13, heading: 0, el: 6 }, world); expect(one.dist).toBeLessThan(13); expect(one.el).toBe(6); expect(blocked(eyeOf(one), terrain, [])).toBe(false); });
  it('离得远时镜头不趴到贴地', () => { expect(tidy({ ...pose, dist: 300, el: 1 }).el).toBeGreaterThan(12); expect(tidy({ ...pose, dist: 20, el: 1 }).el).toBe(3); });
  it('树叶不拦路，但是取景时会避开', () => {
    const { world, terrain } = field(), inside: Pose = { target: [60, -50, 50], dist: 26, heading: 90, el: 4 };
    expect(inLeaves(terrain, 35, -50, 50)).toBe(true); expect(inLeaves(terrain, 35, -58, 50)).toBe(false); expect(blocked([35, -50, 50], terrain, [])).toBe(false);
    expect(sees([20, -50, 50], [60, -50, 50], world)).toBe(false); expect(sees([20, -50, 50], [60, -50, 50], world, undefined, false)).toBe(true);
    const clear = clearView([inside], [inside.target], world), eye = eyeOf(clear); expect(sees(eye, clear.target, world)).toBe(true); expect(inLeaves(terrain, ...eye)).toBe(false);
  });
  it('楼挡在前面就换个方向看', () => {
    const { world } = field(), behind: Pose = { target: [100, -55, 60], dist: 110, heading: 0, el: 12 };
    expect(sees(eyeOf(behind), behind.target, world)).toBe(false); expect(sees(eyeOf(clearView([behind], [behind.target], world)), behind.target, world)).toBe(true);
  });
  it('全景：横屏竖屏都把整座校园装进没被面板挡住的那块', () => {
    const points = [[332, -858], [1003, -691], [365, -140], [5, 13], [-177, -113], [-43, -477]].map(([x, z]) => [x!, -54, z!] as const);
    for (const [size, inset] of [[{ width: 1440, height: 900 }, { left: 388, right: 40, top: 84, bottom: 30 }], [{ width: 390, height: 844 }, { left: 14, right: 14, top: 74, bottom: 114 }]] as const) {
      const one = frameUp({ target: [300, -45, -430], dist: 720, heading: 62, el: 36 }, points, size, inset), middle = { ...size, x: (inset.left + size.width - inset.right) / 2, y: (inset.top + size.height - inset.bottom) / 2 };
      for (const point of points) { const at = onScreen(one, middle, point)!; expect(at.x).toBeGreaterThan(inset.left - 4); expect(at.x).toBeLessThan(size.width - inset.right + 4); expect(at.y).toBeGreaterThan(inset.top - 4); expect(at.y).toBeLessThan(size.height - inset.bottom + 4); }
    }
  });
  it('从沙盘过来：没动过只带地点，自己转过就把朝向带上', () => {
    const aim = { target: [10, -50, -20] as const, az: -90, el: 36, zoom: 2 };
    expect(fromSandbox(aim, aim, { spot: 'plaza' }, '3d')).toEqual({ spot: 'plaza' });
    const turned = fromSandbox({ ...aim, az: -135 }, aim, { spot: 'plaza' }, '3d'); expect(turned).toMatchObject({ spot: 'plaza', x: 10, z: -20, heading: 135 }); expect(turned.dist).toBeGreaterThan(100);
    expect(fromSandbox({ ...aim, az: -135 }, aim, {}, '2d')).not.toHaveProperty('heading');
  });
});

const cell = (key: number, size = 10, x = key * 32): Cell => ({ key, size, chunks: [], min: [x, -60, 0], max: [x + 32, 0, 32] });
const later = (): Promise<void> => new Promise((done) => { setTimeout(done, 0); });
describe('3D 手势', () => {
  const frame = { width: 1440, height: 900 }, start: Pose = { target: [182, -58, -430], dist: 330, heading: 0, el: 40 }, on = (pose: Pose, point: readonly [number, number, number]): { x: number; y: number } => onScreen(pose, frame, point)!;
  /** 画面里近处（下半边）地上的一点 */
  const close = (pose: Pose): readonly [number, number, number] => { const [x, , z] = ahead({ heading: pose.heading, el: 0 }); return [pose.target[0] - x * 75, -60, pose.target[2] - z * 75]; };
  const same = (a: Pose, b: Pose, off = 1e-6): void => { a.target.forEach((v, i) => near(v, b.target[i]!, off)); near(a.dist, b.dist, off); near(a.heading, b.heading, off); near(a.el, b.el, off); };
  it('拖着转：四个方向，近处的楼都跟着手走，朝哪边看都一样', () => {
    for (const heading of [0, 62, 90, 180, 270]) for (const [dx, dy] of [[30, 0], [-30, 0], [0, 30], [0, -30]] as const) {
      const pose = { ...start, heading }, point = close(pose), was = on(pose, point), now = on(swung(pose, dx, dy), point);
      if (dx) expect(Math.sign(now.x - was.x), `${heading} 横 ${dx}`).toBe(Math.sign(dx)); else expect(Math.sign(now.y - was.y), `${heading} 竖 ${dy}`).toBe(Math.sign(dy));
    }
    near(swung(start, 30, 0).heading, 8.4); near(swung(start, 0, 30).el, 46);
  });
  it('拖着移：正中的地面严格跟手，原路拖回就回原处', () => {
    for (const heading of [0, 90, 200]) { const pose = { ...start, heading }, moved = panned(pose, frame.height, 60, 0), at = on(moved, pose.target); near(at.x, 780, .01); near(at.y, 450, .01); expect(on(panned(pose, frame.height, 0, -60), pose.target).y).toBeLessThan(400); same(panned(moved, frame.height, -60, 0), pose); }
  });
  it('缩放：手指下面那一点不动；放大再缩小、缩小再放大都回到原样', () => {
    const { terrain } = field(), pose: Pose = { target: [100, -58, 60], dist: 120, heading: 20, el: 35 };
    for (const [x, y] of [[720, 450], [300, 700], [1100, 260], [760, 380]] as const) for (const factor of [2, .5, 1.07]) {
      const pivot = pivotAt(pose, frame, x, y, terrain)!, one = zoomed(pose, factor, pivot), at = on(one, pivot); near(at.x, x, .01); near(at.y, y, .01);
      const again = pivotAt(one, frame, x, y, terrain)!, back = zoomed(one, 1 / factor, again); pivot.forEach((v, i) => near(v, again[i]!, .02)); eyeOf(back).forEach((v, i) => near(v, eyeOf(pose)[i]!, .05));
    }
    expect(pivotAt({ ...pose, el: 3 }, frame, 720, 20)).toBeUndefined(); same(zoomed(zoomed(pose, 3), 1 / 3), pose);
  });
  it('缩放到头就停，中心也不再跟着跑', () => { const pivot = [0, -60, 0] as const; same(zoomed({ ...start, dist: 5 }, 4, pivot), { ...start, dist: 5 }); same(zoomed({ ...start, dist: 1900 }, .2, pivot), { ...start, dist: 1900 }); });
  it('松手滑行：慢慢松手照旧，甩得再快也有上限，方向不变', () => {
    for (const most of [FLING.turn, FLING.move]) { const [slow] = coast(.05, 0, most); near(slow, .05, .001); for (const fast of [1, 4, 40]) { const [x, y] = coast(-fast * 3, fast * 4, most); expect(Math.hypot(x, y)).toBeLessThanOrEqual(most + 1e-9); near(x / y, -.75, 1e-6); } }
    expect(coast(0, 0, 1)).toEqual([0, 0]); const fling = swung(start, coast(3.7, 0, FLING.turn)[0] * GLIDE, 0).heading; expect(fling).toBeGreaterThan(30); expect(fling).toBeLessThanOrEqual(36);
  });

  /** 真的手势监听接上真的计算：和 solid.ts 里 pinch 的写法一致 */
  const fingers = (): { put: (type: string, points: readonly (readonly [number, number])[], only?: number) => void; now: () => Pose; calls: number[]; stop: () => void } => {
    const el = document.createElement('div'); let pose = start, clock = 0; const calls: number[] = [];
    const stop = listen(el, { drag() { /* 用不到 */ }, wheel() { /* 用不到 */ }, tap() { /* 用不到 */ }, twice() { /* 用不到 */ }, end() { /* 用不到 */ }, pinch(factor, _, dx, dy, x, y) {
      calls.push(factor); const half = (): void => { pose = panned(pose, frame.height, dx / 2, dy / 2); }; half(); pose = zoomed(pose, factor, pivotAt(pose, frame, x - dx / 2, y - dy / 2)); half();
    } });
    return { calls, stop, now: () => pose, put: (type, points, only) => { clock += 16; points.forEach(([clientX, clientY], pointerId) => { if (only === undefined || only === pointerId) el.dispatchEvent(Object.assign(new MouseEvent(type, { clientX, clientY, bubbles: true }), { pointerId })); }); } };
  };
  const two = (dx: number, half = 50): readonly (readonly [number, number])[] => [[700 + dx - half, 300], [700 + dx + half, 300]];
  it('双指左右来回三趟回到原处：中心、远近分毫不差，平移途中也不缩放', () => {
    const hand = fingers(); hand.put('pointerdown', two(0)); let far = 0;
    for (let i = 1; i <= 60; i++) { hand.put('pointermove', two(40 * Math.sin(i / 60 * 6 * Math.PI))); far = Math.max(far, Math.abs(hand.now().target[0] - start.target[0])); near(hand.now().dist, 330, 1e-6); near(hand.now().target[2], -430, 1e-6); }
    expect(far).toBeGreaterThan(10); expect(hand.calls).toHaveLength(60); same(hand.now(), start); hand.stop();
  });
  it('边移边捏，再原路退回：回到原处', () => {
    const hand = fingers(), path = Array.from({ length: 31 }, (_, i) => two(i * 3, 50 + i * 2)); hand.put('pointerdown', path[0]!);
    for (const step of path.slice(1)) hand.put('pointermove', step); expect(hand.now().dist).toBeLessThan(180); for (const step of path.slice(0, -1).reverse()) hand.put('pointermove', step); same(hand.now(), start, .05); hand.stop();
  });
  it('只有一根手指动：不等另一根，这一帧就算', async () => {
    const hand = fingers(); hand.put('pointerdown', two(0)); hand.put('pointermove', [[600, 300], [750, 300]], 0); expect(hand.calls).toHaveLength(0); await new Promise((done) => { requestAnimationFrame(done); }); expect(hand.calls).toEqual([1.5]); hand.stop();
  });
});

describe('高清块的显存池', () => {
  const make = (budget: number, fade = 100) => {
    const log: string[] = [], waits = new Map<number, { done: () => void; fail: () => void; signal: AbortSignal }>();
    const pool = new Pool<string>(budget, {
      load: ({ key }, signal) => new Promise((ok, no) => { log.push(`取${key}`); waits.set(key, { done: () => ok(`块${key}`), fail: () => no(new Error('断网')), signal }); }),
      free: (_, { key }) => { log.push(`放${key}`); }, show: () => undefined
    }, fade);
    const finish = async (...keys: number[]): Promise<void> => { keys.forEach((key) => waits.get(key)!.done()); await later(); };
    return { pool, log, waits, finish };
  };
  it('离得近的先取，超过上限的不取，任何时候都不超额', async () => {
    const { pool, log, finish } = make(25); pool.step([0, 1, 2, 3].map((key) => cell(key)), 0);
    expect(log).toEqual(['取0', '取1']); expect(pool.used).toBe(20); await finish(0, 1); pool.step([0, 1, 2, 3].map((key) => cell(key)), 50); expect(pool.used).toBe(20); expect(pool.peak).toBeLessThanOrEqual(25);
  });
  it('换地方：旧的淡出、放掉以后，才去取新的', async () => {
    const { pool, log, finish } = make(20); let time = 0; const run = (cells: Cell[], n: number): void => { for (let i = 0; i < n; i++) pool.step(cells, time += 50); };
    run([cell(0), cell(1)], 1); await finish(0, 1); run([cell(0), cell(1)], 4); expect(pool.items).toHaveLength(2);
    log.length = 0; run([cell(8), cell(9)], 1); expect(log).toEqual([]); run([cell(8), cell(9)], 5);
    expect(log.slice(0, 2).sort()).toEqual(['放0', '放1']); expect(log.slice(2)).toEqual(['取8', '取9']); expect(pool.peak).toBeLessThanOrEqual(20);
  });
  it('走远了，没取完的直接取消，迟到的也不留', async () => {
    const { pool, log, waits, finish } = make(20); pool.step([cell(0)], 0); pool.step([cell(5)], 16);
    expect(waits.get(0)!.signal.aborted).toBe(true); await finish(0); expect(log).toContain('放0'); expect(pool.has(0)).toBe(false); expect(pool.has(5)).toBe(true);
  });
  it('没取到就先留着轻壳，过一会儿再试；几次不行就算了', async () => {
    const { pool, log, waits } = make(20); let time = 1; pool.step([cell(0)], time);
    for (let i = 0; i < 6; i++) { waits.get(0)!.fail(); await later(); pool.step([cell(0)], time + 1); time += 200_000; pool.step([cell(0)], time); }
    expect(log.filter((line) => line === '取0')).toHaveLength(4); expect(pool.failed).toBe(false); expect(pool.used).toBe(0);
  });
  it('关掉时全部放掉、全部取消', async () => {
    const { pool, log, waits, finish } = make(30); pool.step([cell(0), cell(1)], 0); await finish(0); pool.close();
    expect(log).toContain('放0'); expect(waits.get(1)!.signal.aborted).toBe(true); expect(pool.used).toBe(0); await finish(1); expect(log).toContain('放1'); expect(pool.step([cell(2)], 9)).toBe(false);
  });
  it('排先后：近的在前，画面外的往后，已经装着的占先，太远的不要', () => {
    const eye = [16, -30, 16] as const, cells = [cell(3), cell(1), cell(0), cell(40)]; expect(gap(cell(0), eye)).toBe(0); expect(gap(cell(1), eye)).toBe(16);
    expect(rank(cells, eye, () => true, () => false, 300).map(({ key }) => key)).toEqual([0, 1, 3]);
    expect(rank([cell(1), cell(2)], eye, ({ key }) => key !== 1, () => false, 300).map(({ key }) => key)).toEqual([1, 2]);
    expect(rank([cell(1), cell(9)], [16, -30, 16], () => true, () => false, 300, { target: [300, -50, 16], dist: 20 })[0]!.key).toBe(9); // 正看着的那一片也算近
    expect(rank([cell(1), cell(2, 10, 34)], eye, () => true, (key) => key === 2, 300)[0]!.key).toBe(2);
  });
  it('按设备分档：弱手机 12、一般手机 24、桌面 64 MiB；掉线过就降一档；网址可以指定', () => {
    const device = (rest: Partial<Device>): Device => ({ touch: false, width: 1400, density: 1, memory: 8, cores: 8, ...rest }), mib = (one: Device, search = '', drops = 0): number => tierFor(one, search, drops).budget / 2 ** 20;
    expect(mib(device({}))).toBe(64); expect(mib(device({ touch: true }))).toBe(24); expect(mib(device({ touch: true, memory: 2 }))).toBe(12); expect(mib(device({ saveData: true }))).toBe(12);
    expect(mib(device({}), '', 1)).toBe(24); expect(mib(device({}), '', 9)).toBe(12); expect(mib(device({}), '?pool=16')).toBe(16); expect(mib(device({}), '?pool=99999')).toBe(64);
  });
});

describe('数据包', () => {
  const chunk = (origin: number[], zone = 1): object => ({ file: `chunks/${zone}-${origin.join('_')}.ci`, origin, min: origin, max: origin.map((v) => v + 32), zone, inst: 100, slant: 2, decoded: 9 });
  const manifest = { build: '047-v6', layers: { day: [{ x: 1, z: 2, file: 'day/1-2.webp' }, { x: 'a', z: 1, file: 'day/a.webp' }, { x: 0, z: 0, file: '../secret' }], night: [], thumb: 'thumb.webp' }, chunks: [chunk([-128, -60, -256]), chunk([-128, -60, -256], 2), chunk([0, -60, -224])] };
  const meta = { origin: [-178, -956], pixelsPerBlock: 2, tileSize: 512, polygon: [[-178, -956], [1003, 13]], boxes: [{ min: [0, -60, 0], max: [1, 2, 3] }] };
  it('只收清单里写得完整的块，网址带版本号', () => {
    const pack = readPack(manifest, meta); expect(pack.flat!.day).toEqual([{ x: 1, z: 2, url: '/campus-maps/day/1-2.webp?v=047-v6' }]); expect(pack.size).toEqual([1182, 970]);
    expect(pack.solid!.cells).toHaveLength(2); expect(pack.solid!.cells[0]!.chunks).toHaveLength(2); expect(pack.solid!.cells[0]!.size).toBe(2 * weigh(100, 2)); expect(weigh(100, 2)).toBe(1824);
  });
  it('清单不全：抛 MapMissing，由页面换成说明；只有平面图也能用', () => {
    for (const [a, b] of [[null, meta], [manifest, null], [manifest, {}], ['x', meta]]) expect(() => readPack(a, b)).toThrow(MapMissing);
    const flat = readPack({ ...manifest, chunks: [] }, meta); expect(flat.solid).toBeUndefined(); expect(flat.flat).toBeDefined(); expect(readPack({ build: 'x' }, meta).flat).toBeUndefined();
  });
  it('32 格一片的格子对得上块的位置', () => {
    const chunks = [[-128, 0, -256], [160, 0, 32]].map((origin) => ({ origin, min: origin, max: origin, zone: 1, size: 1, url: '' }) as unknown as Chunk), grid = gridOf(chunks);
    expect([grid.x, grid.z, grid.width, grid.height]).toEqual([-128, -256, 10, 10]); expect(cellsOf(chunks, grid).map(({ key }) => key)).toEqual([0, 99]);
  });
  it('高清块解码：按列存的字节拼回来，按朝向分段，长度不对就报错', () => {
    const n = 3, m = 1, buffer = new ArrayBuffer(32 + n * 16 + m * 112), bytes = new Uint8Array(buffer), quads = new Uint32Array(n * 4); new Uint32Array(buffer, 0, 8).set([n, m]);
    [0, 2, 2].forEach((side, i) => quads.set([i + 1, side << 20 | 7, 0xabcdef, i], i * 4));
    const raw = new Uint8Array(quads.buffer); for (let column = 0; column < 16; column++) for (let i = 0; i < n; i++) bytes[32 + column * n + i] = raw[i * 16 + column]!;
    const [group, ...rest] = readChunk(buffer); expect(rest).toEqual([]); expect([...group!.quads]).toEqual([...quads]); expect(group!.turns).toEqual([0, 1, 1, 3, 3, 3, 3]); expect(group!.slants!.count).toBe(1);
    expect(() => readChunk(buffer.slice(0, -1))).toThrow(); expect(() => readChunk(new ArrayBuffer(3))).toThrow();
  });
  it('轻壳解码：量出每一格最高的实心面，树叶另外记', () => {
    const head = new TextEncoder().encode(JSON.stringify({ quads: 2, origin: [0, -60, 0], atlas: [8, 1], shadow: { width: 4, height: 4 } })), quads = [[3 << 12 | 9, 0, 0, 2, 1], [3 << 12 | 4, 2, 1, 1, 1]], body = new Uint8Array(16);
    quads.forEach(([a, u, v, w, h], i) => [a! & 255, a! >> 8, u!, 0, v!, 0, w!, h!].forEach((value, k) => { body[k * 2 + i] = value; }));
    const data = new Uint8Array(4 + head.length + 16); new DataView(data.buffer).setUint32(0, head.length, true); data.set(head, 4); data.set(body, 4 + head.length);
    const atlas = new Uint8Array(32); atlas[8] = 5; const { terrain, count } = readShell(data.buffer, atlas.buffer, [5]);
    expect(count).toBe(2); expect([...terrain.top.slice(0, 3)]).toEqual([-50, -50, -60]); expect(terrain.top[6]).toBe(-60); expect(terrain.crown![6]).toBe(-55); expect(inLeaves(terrain, 2.5, -55.5, 1.5)).toBe(true);
  });
  it('材质分类：玻璃、树叶、水、灯', () => { expect(['white_stained_glass', 'oak_leaves', 'water_still', 'lantern', 'sea_lantern', 'bricks'].map(classOf)).toEqual([1, 2, 3, 4, 4, 0]); });
});

/** 047-v7 写明的投影（infra/maps/offline/FORMAT.md） */
const LENS: Matrix = { u: [8, 0, 8, 5040], v: [-4, -10, 4, 6904] };
describe('斜视图：投影', () => {
  it('立足点落在契约写的像素上；带着高度反算，来回不走样', () => {
    const [u, v] = project(LENS, [319, -60, -647]); expect([u, v]).toEqual([2416, 3640]); expect(project(LENS, [319, -33.7, -647])).toEqual([2416, 3377]);
    for (const at of [[319, -60, -647], [432.5, -33.15, -431.5], [-62, 12, -88.5], [0, 0, 0]] as const) { const [x, z] = unproject(LENS, ...project(LENS, at), at[1]); near(x, at[0]); near(z, at[2]); }
  });
  it('不给对高度就偏了：同一个像素，在屋顶和在地面不是同一格', () => {
    const [u, v] = project(LENS, [82, 12, -91.5]), roof = unproject(LENS, u, v, 12), ground = unproject(LENS, u, v, -60);
    near(roof[0], 82); expect(Math.hypot(ground[0] - 82, ground[1] + 91.5)).toBeGreaterThan(100);
    expect(ground[0] - 82).toBeCloseTo(90); expect(ground[1] + 91.5).toBeCloseTo(-90); // 镜头朝东北，越往下看到的越靠东北
  });
  it('地面那一层的画布变换就是契约里的六个系数；正俯视时原样不动', () => {
    expect(layAt(LENS, -60, 1, 0, 0)).toEqual([8, -4, 8, 4, 5040, 7504]); expect(layAt(TOP, -60, 2, 10, 20)).toEqual([2, 0, 0, 2, 10, 20]);
    const per = Math.hypot(8, 8), [u, v] = project(shrink(LENS, per), [10, -60, 20]), [wide, tall] = project(LENS, [10, -60, 20]); near(u, wide / per); near(v, tall / per);
  });
  it('朝里看先碰到哪一面：屋顶、外墙、碰不到', () => {
    const box = { min: [0, -60, 0], max: [20, -20, 20] } as const, hit = (at: readonly [number, number, number]): number | undefined => strike(LENS, ...project(LENS, at), box);
    near(hit([10, -20, 10])!, -20); near(hit([0, -40, 10])!, -40); near(hit([10, -45, 20])!, -45); expect(hit([-30, -60, 60])).toBeUndefined();
  });
  it('放大到原图一个像素占满屏幕一个像素起就不平滑；分级按画布像素挑', () => {
    const per = Math.hypot(8, 8), levels = [.125, .25, .5, 1];
    expect(crispAt(per, per)).toBe(true); expect(crispAt(per * 2, per)).toBe(true); expect(crispAt(per * .9, per)).toBe(false);
    expect([.1, .13, .2, .5, .54, .6, 1, 4].map((k) => levelFor(k * per, per, levels))).toEqual([0, 0, 1, 2, 2, 3, 3, 3]);
  });
});

describe('斜视图：数据包', () => {
  const sky = (id: string): object => ({ thumb: { file: `oblique/${id}/thumb.webp` }, tiles: [{ level: 0, x: 0, y: 0, file: `oblique/${id}/0/0_0.webp` }, { level: 1, x: 1, y: 0, file: `oblique/${id}/1/1_0.webp` }, { level: 7, x: 0, y: 0, file: 'oblique/x.webp' }, { level: 1, x: -1, y: 0, file: 'oblique/y.webp' }, { level: 1, x: 0, y: 0, file: '../z.webp' }] });
  const layer = (): Record<string, unknown> => Object.fromEntries(skyIds.map((id) => [id, sky(id)]));
  const info = { version: 1, matrix: LENS, heading: 45, elevation: 30, ground: -60, size: [1024, 1024], content: [20, 30, 1000, 990], tileSize: 512, levels: [{ level: 0, scale: .5 }, { level: 1, scale: 1 }], hit: { file: 'oblique/hit.png', size: [128, 128], scale: .125, ids: ['', 'b01'] }, anchors: { b01: { world: [0, 0, 0], pixel: [100, 200] } } };
  const read = (by: unknown, about: unknown): ReturnType<typeof readPack> => readPack({ build: '047-v7', layers: { day: [{ x: 1, z: 2, file: 'day/1-2.webp' }], night: [], thumb: 'thumb.webp', oblique: by } }, { origin: [-178, -956], pixelsPerBlock: 2, tileSize: 512, oblique: about });
  it('四种天色按级分好，网址带版本号；级数、格位、路径不对的块不收', () => {
    const { oblique } = read(layer(), info); expect(oblique).toMatchObject({ heading: 45, el: 30, ground: -60, width: 1024, tile: 512, levels: [.5, 1], anchors: { b01: [100, 200] } }); near(oblique!.density, 11.314);
    expect(Object.keys(oblique!.skies)).toEqual([...skyIds]); expect(oblique!.skies.rain.thumb).toBe('/campus-maps/oblique/rain/thumb.webp?v=047-v7');
    expect(oblique!.skies.day.tiles).toEqual([[{ x: 0, z: 0, url: '/campus-maps/oblique/day/0/0_0.webp?v=047-v7' }], [{ x: 1, z: 0, url: '/campus-maps/oblique/day/1/1_0.webp?v=047-v7' }]]);
    expect(oblique!.hit).toEqual({ url: '/campus-maps/oblique/hit.png?v=047-v7', width: 128, height: 128, scale: .125, ids: ['', 'b01'] });
  });
  it('旧包没有、只写了一半、版本不认识：退回正俯视图，页面照开', () => {
    const { rain: _, ...three } = layer(), bare = { ...layer(), dusk: { thumb: { file: 'oblique/dusk/thumb.webp' }, tiles: [] } };
    const cases: [unknown, unknown][] = [[undefined, undefined], [layer(), undefined], [undefined, info], [layer(), { ...info, version: 2 }], [three, info], [bare, info], [layer(), { ...info, matrix: { u: [8, 0, 8, 1], v: [8, 0, 8, 1] } }], [layer(), { ...info, matrix: null }], [layer(), { ...info, levels: [{ level: 0, scale: .3 }, { level: 1, scale: 1 }] }], [layer(), { ...info, levels: [] }], ['x', 'y']];
    for (const [by, about] of cases) { const pack = read(by, about); expect(pack.oblique, JSON.stringify(about)?.slice(0, 80)).toBeUndefined(); expect(pack.flat!.day).toHaveLength(1); }
  });
  it('点选图的比例不是正数就不用它，底图照样能用', () => {
    for (const scale of [0, -.125, Number.NaN, Infinity, '0.125', undefined]) { const { oblique } = read(layer(), { ...info, hit: { ...info.hit, scale } }); expect(oblique, String(scale)).toBeDefined(); expect(oblique!.hit, String(scale)).toBeUndefined(); }
  });
  it('没有点选图也能用：按楼的外框来点', () => { const { hit: _, ...rest } = info; expect(read(layer(), rest).oblique).toBeDefined(); expect(read(layer(), rest).oblique!.hit).toBeUndefined(); });
});

describe('斜视图：换天色时图取不到', () => {
  it('看的是正要用的那种天色，不是刚打开时那种', () => {
    const skies = Object.fromEntries(skyIds.map((id) => [id, { thumb: id, tiles: [[]] }])), map = { levels: [1], density: 8, tile: 512, skies } as unknown as Parameters<typeof slantArt>[2];
    const shelf = { bad: (url: string) => url === 'night', get: () => undefined } as unknown as Shelf, pen = {} as CanvasRenderingContext2D;
    const art = slantArt(pen, shelf, map, 'day'); expect(art.broken()).toBe(false); art.sky('night', true); expect(art.broken()).toBe(true);
    const dark = slantArt(pen, shelf, map, 'night'); expect(dark.broken()).toBe(true); dark.sky('day', true); expect(dark.broken()).toBe(false);
  });
});

describe('斜视图：点选', () => {
  const ids = ['', ...buildings.map(({ no }) => `b${String(no).padStart(2, '0')}`)], size = 40;
  /** 每栋楼占一条 40×2 的横条；12 号那条故意也填上 */
  const mask: Mask = { width: size, height: size, scale: .125, ids, data: Uint8Array.from({ length: size * size }, (_, i) => { const no = Math.floor(Math.floor(i / size) / 2) + 1; return no < ids.length ? no : 0; }) };
  it('像素除以 8 落在哪一格就是哪一格；图外面是空的', () => { expect(markAt(mask, 0, 0)).toBe(1); expect(markAt(mask, 7.9, 15.9)).toBe(1); expect(markAt(mask, 0, 16)).toBe(2); expect([markAt(mask, -1, 0), markAt(mask, 0, 321), markAt(mask, 320, 0)]).toEqual([0, 0, 0]); });
  it('每个编号对上地图里的同一处；没登记名称的 12 号就算写进图里也点不出来', () => {
    const got = buildings.map(({ no }) => itemAt(mask, 4, (no - 1) * 16 + 4));
    expect(got).toEqual(['sign', 'track', 'redwhite', 'b4', 'canteen', 'b6', 'b7', 'b8', 'b9', 'b10', 'b11', undefined, 'b13', 'luoshan-3', 'luoshan-1', 'luoshan-2']);
    for (const id of got) if (id) expect(itemOf(id)?.name).toBeTruthy();
    expect(houseOf(ids, 12)).toBeUndefined(); expect(houseOf(ids, 0)).toBeUndefined(); expect(houseOf(['', 'northeast', 'b4'], 2)).toBeUndefined();
  });
  it('读出来的像素和清单里的立足点对不上，就不用这张图', () => { expect(sound(mask, { b01: [4, 4], b02: [4, 20], courts: [9, 9] })).toBe(true); expect(sound(mask, { b01: [4, 20] })).toBe(false); expect(sound(mask, {})).toBe(false); });
  it('描边：直边收成几个角，中间的洞单独一圈，碎块不描', () => {
    const data = new Uint8Array(size * size); for (let y = 5; y < 25; y++) for (let x = 5; x < 35; x++) if (!(y >= 10 && y < 20 && x >= 10 && x < 20)) data[y * size + x] = 1; data[38 * size + 2] = 1;
    const loops = outlineOf({ ...mask, data }, 1); expect(loops).toHaveLength(2);
    for (const [i, low, right, bottom] of [[0, 5, 35, 25], [1, 10, 20, 20]] as const) { expect(loops[i]).toHaveLength(4); for (const [x, y] of [[low, low], [right, low], [right, bottom], [low, bottom]] as const) expect(Math.min(...loops[i]!.map(([a, b]) => Math.hypot(a - x, b - y)))).toBeLessThanOrEqual(1.1); }
    expect(outlineOf(mask, 0)).toEqual([]);
  });
});

describe('斜视图：换到立体图', () => {
  it('同一个中心，朝东北、俯角 30°，画面里一样大', () => {
    const from = { x: 156.7, z: -346.9, y: -39, scale: 6.71 }, to = across(from, '3d', 900, { heading: 45, el: 30 });
    expect(to).toMatchObject({ x: 156.7, z: -346.9, y: -39, heading: 45, el: 30 }); near(to.dist!, distFor(900 / 6.71)); expect(readSpot(writeSpot(to))).toMatchObject({ heading: 45, el: 30, y: -39 });
    const back = across(to, '2d', 900); near(back.scale!, 6.71, .05); expect(back).toMatchObject({ x: 156.7, z: -346.9, y: -39 });
  });
  it('链接写 k 或者 scale 都认，两个都有听 k 的；写出去只用 k', () => {
    expect(readSpot('#x=22&z=-528&scale=1.2')).toEqual({ x: 22, z: -528, scale: 1.2 }); expect(readSpot('#x=22&z=-528&k=1.2')).toEqual({ x: 22, z: -528, scale: 1.2 }); expect(readSpot('#x=1&z=2&k=3&scale=9')!.scale).toBe(3);
    expect(writeSpot({ x: 22, z: -528, scale: 1.2 })).toContain('k=1.2'); expect(writeSpot({ x: 22, z: -528, scale: 1.2 })).not.toContain('scale');
  });
  it('超豪四栋围着的空地从这边看不见，牌子另有位置；别处都用原来的', () => expect(mapItems.filter(({ pin }) => pin).map(({ id }) => id)).toEqual(['white']));
});

describe('图片架', () => {
  it('一次只取六张；后来不想要的不取；取不到的不再试；太久没用的扔掉', async () => {
    const asked: string[] = [], landed: [string, boolean][] = [], real = globalThis.Image, open: Record<string, (ok: boolean) => void> = {};
    globalThis.Image = class { src = ''; decoding = ''; decode(): Promise<void> { asked.push(this.src); return new Promise((ok, no) => { open[this.src] = (good) => (good ? ok() : no(new Error('坏图'))); }); } } as never;
    try {
      const shelf = new Shelf(7, (url, ok) => landed.push([url, ok])), names = (from: number, to: number): string[] => Array.from({ length: to - from }, (_, i) => `t${from + i}`), settle = (): Promise<void> => new Promise((done) => { setTimeout(done); });
      shelf.want(names(0, 9)); expect(asked).toEqual(names(0, 6)); shelf.want(['t0', 't20']); open.t0!(true); open.t1!(false); await settle();
      expect(asked).toEqual([...names(0, 6), 't20']); expect(landed).toEqual([['t0', true], ['t1', false]]); expect(shelf.get('t0')).toBeDefined(); expect(shelf.get('t1')).toBeUndefined(); expect(shelf.bad('t1')).toBe(true);
      shelf.want(['t1']); expect(asked.filter((url) => url === 't1')).toHaveLength(1);
      for (const url of ['t2', 't3', 't4', 't5', 't20']) { open[url]!(true); await settle(); } expect(shelf.get('t2')).toBeDefined(); shelf.want(['t21']); open.t21!(true); await settle(); expect(shelf.get('t0')).toBeUndefined(); expect(shelf.get('t2')).toBeDefined(); expect(shelf.get('t21')).toBeDefined();
      shelf.close(); shelf.want(['t30']); expect(asked).not.toContain('t30');
    } finally { globalThis.Image = real; }
  });
});

describe('桌面上的影子', () => {
  const edge = [[0, 0], [400, 0], [400, 400], [0, 400]] as const, hole = [[160, 160], [240, 160], [240, 240], [160, 240]] as const;
  const of = (shade: ReturnType<typeof shadeOf>, part: 'tight' | 'wide', x: number, z: number): number => shade[part][Math.floor((z - shade.z) / shade.step) * shade.width + Math.floor((x - shade.x) / shade.step)]!;
  it('校园里面是满的，中间空出来的地方不算，往外越来越淡', () => {
    const shade = shadeOf({ origin: [0, 0], size: [400, 400], edge, holes: [hole] });
    expect(of(shade, 'tight', 80, 80)).toBe(255); expect(of(shade, 'tight', 200, 200)).toBe(0); expect(of(shade, 'tight', -60, 200)).toBe(0);
    const out = [2, 40, 90, 140].map((d) => of(shade, 'wide', 400 + d, 200)); expect(out).toEqual([...out].sort((a, b) => b - a)); expect(out[0]).toBeGreaterThan(out[2]!);
  });
  it('铺到图的边上已经是零，桌面上看不出一条方方的边', () => {
    const shade = shadeOf({ origin: [0, 0], size: [400, 400], edge, holes: [] });
    for (const part of [shade.tight, shade.wide]) for (let i = 0; i < shade.width; i++) { expect(part[i]).toBe(0); expect(part[(shade.height - 1) * shade.width + i]).toBe(0); }
  });
  it('清单里没写边线，就按整张图的方框来', () => { const shade = shadeOf({ origin: [0, 0], size: [400, 400], edge: [], holes: [] }); expect(of(shade, 'tight', 200, 200)).toBe(255); expect(of(shade, 'tight', -60, 200)).toBe(0); });
});

describe('名称牌与光', () => {
  it('互相压住时要紧的留下，面板下面的不写', () => {
    const tag = (id: string, x: number, order: number) => ({ id, x, y: 100, w: 80, h: 30, order }), room = { left: 0, top: 0, right: 500, bottom: 500 };
    expect([...pickTags([tag('远', 110, 5), tag('近', 100, 1), tag('旁边', 300, 9)], room)].sort()).toEqual(['旁边', '近'].sort());
    // 两块牌子远近来回换：写着的那块留着，不会你一下我一下
    let held: ReadonlySet<string> = new Set(['甲']); for (let i = 0; i < 10; i++) { held = pickTags([tag('甲', 100, 1000 + i % 2), tag('乙', 120, 1000.5)], room, [], 6, held); expect([...held]).toEqual(['甲']); }
    expect(pickTags([tag('甲', 100, 1000), tag('选中', 120, 0)], room, [], 6, new Set(['甲'])).has('甲')).toBe(false); // 选中的总能写上
    expect(pickTags([tag('近', 100, 1)], room, [{ left: 60, right: 140, top: 60, bottom: 120 }]).size).toBe(0);
  });
  it('四种天色都有，过渡两头就是原样；只有夜里灯光最亮，雨天才湿', () => {
    expect(Object.keys(lights).sort()).toEqual(['day', 'dusk', 'night', 'rain']); expect(mixLight(lights.day, lights.night, 1)).toEqual(lights.night);
    expect(lights.night.windows).toBeGreaterThan(lights.dusk.windows); expect(lights.day.windows).toBe(0); expect(Object.entries(lights).filter(([, { wet }]) => wet > 0).map(([sky]) => sky)).toEqual(['rain']);
  });
});

describe('地图页面', () => {
  const all = (dir: string): string[] => readdirSync(resolve(process.cwd(), 'src', dir), { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? all(`${dir}/${entry.name}`) : [`${dir}/${entry.name}`]));
  it('两个目录网址都有页面，共用一个外壳', () => { for (const view of ['2d', '3d']) { const page = `pages/campus-maps/${view}/index/index.astro`; expect(existsSync(resolve(process.cwd(), 'src', page))).toBe(true); expect(src(page)).toContain('<MapApp'); } });
  it('程序都在本站，不从别处取', () => {
    for (const file of [...all('scripts/map'), ...all('lib/map'), 'components/MapApp.astro']) expect(src(file).replace(/http:\/\/www\.w3\.org\/\S+/g, ''), file).not.toMatch(/https?:\/\/|\/\/(cdn|unpkg)/);
    const { dependencies } = JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8')) as { dependencies: Record<string, string> }; expect(dependencies.three).toMatch(/^\d/);
  });
  it('立体地图的引擎只在 3D 里才下载', () => { const app = src('scripts/map/app.ts'); expect(app).not.toMatch(/^import [^\n]*(three|\.\/solid|\.\/flat)/m); expect(app).toContain("import('./solid')"); });
  it('贴图不开各向异性，也不让显卡自己缩', () => { const solid = src('scripts/map/solid.ts'); expect(solid).not.toMatch(/anisotrop|generateMipmap/i); expect(solid).toContain('gl.NEAREST_MIPMAP_LINEAR'); expect(solid).toContain('forceContextLoss()'); });
});
