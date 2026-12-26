import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { labelSpot, namedBuildings, nameLines, placeNames } from '../src/lib/buildings';
import { buildings } from '../src/lib/massing';
import { cameraFor, defaultPlace, map2dLink, map3dLink, outline, overview, pinOn, places, planView, stills, viewOf, viewOfStop, walk, walked, walkPath, type FrameBox } from '../src/lib/campus';
import { heroCamera, hitBox, matrix, mixCamera, project, ray, turn, type Camera, type Vec3 } from '../src/lib/camera';
import { photos, srcset, type Photo } from '../src/lib/photos';
import { kilobytes, publicFile, webpSize } from './webp';

const listing = (dir: string): string[] => readdirSync(resolve(process.cwd(), dir), { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? listing(`${dir}/${entry.name}`) : [`${dir}/${entry.name}`]));
const code = (pattern = /\.(astro|ts|css)$/): string => listing('src').filter((file) => pattern.test(file) && !file.includes('/vendor/')).map((file) => readFileSync(resolve(process.cwd(), file), 'utf8')).join('\n');
const box: FrameBox = { left: 300, top: 120, width: 1000, height: 700 };

describe('沙盘相机', () => {
  const cameras: [string, Camera][] = [['全景', cameraFor(overview, box)], ['平面图', cameraFor(planView, box)], ['广场', cameraFor(viewOf(places.find((place) => place.id === 'plaza')!), box)], ['首屏机位', heroCamera({ left: 0, top: -80, width: 1440 })]];
  it.each(cameras)('%s：显卡用的矩阵和标记用的投影算出同一个像素', (_name, camera) => {
    const m = matrix(camera, 1440, 900);
    for (const [x, y, z] of [[318, -10, -646], [186, -57, -572], [240, 11, -500]] as Vec3[]) {
      const clip = [0, 1, 3].map((row) => m[row]! * x + m[4 + row]! * y + m[8 + row]! * z + m[12 + row]!) as [number, number, number], at = project(camera, [x, y, z]);
      expect((clip[0] / clip[2] + 1) / 2 * 1440).toBeCloseTo(at.x, 1);
      expect((1 - clip[1] / clip[2]) / 2 * 900).toBeCloseTo(at.y, 1);
    }
  });
  it.each(cameras)('%s：点到画面上的哪里，视线就从那里穿过去', (_name, camera) => {
    const point: Vec3 = [300, -20, -640], at = project(camera, point), line = ray(camera, at.x, at.y);
    const near = [0, 1, 2].map((i) => point[i]! - .5) as unknown as Vec3, far = [0, 1, 2].map((i) => point[i]! + .5) as unknown as Vec3;
    expect(hitBox(line, near, far)).toBeLessThan(Infinity);
    expect(hitBox(ray(camera, at.x + 60, at.y), near, far)).toBe(Infinity);
  });
  it('转向走近路，过渡的两端就是原来的镜头', () => {
    expect(turn(170, -170)).toBe(190);
    expect(turn(-70, 290)).toBe(-70);
    const [a, b] = [cameras[0]![1], cameras[3]![1]];
    expect(mixCamera(a, b, 0)).toEqual(a);
    const end = mixCamera(a, b, 1);
    expect(end.scale).toBeCloseTo(b.scale, 6); expect(project(end, [261, -26, -612]).x).toBeCloseTo(project(b, [261, -26, -612]).x, 3);
  });
  it('首屏照片和模型是同一机位：十道竖条都落在照片里量到的位置', () => {
    // 在 2560×1494 的原图第 760 行上逐条量出的横坐标；竖条在西墙 x=261，每 6 格一道
    const measured = [1151, 1186, 1222.5, 1261.5, 1303, 1346.5, 1393, 1442.5, 1495, 1552], camera = heroCamera({ left: 0, top: 0, width: 1985 });
    measured.forEach((column, i) => {
      let low = -60, high = 40;
      for (let step = 0; step < 40; step++) { const y = (low + high) / 2; if (project(camera, [261, y, -674.5 + 6 * i]).y > 760) low = y; else high = y; }
      expect(Math.abs(project(camera, [261, low, -674.5 + 6 * i]).x - column)).toBeLessThan(3);
    });
  });
});

describe('沙盘上的地点', () => {
  it('八处地点的称呼都来自楼名登记表，照片都登记过', () => {
    expect(places.map((place) => place.name).sort()).toEqual(Object.values(placeNames).sort());
    for (const place of [...places, ...walk]) { expect(photos[place.photo]).toBeDefined(); expect(place.note.length).toBeGreaterThan(5); }
    expect(places.some((place) => place.id === defaultPlace)).toBe(true);
  });
  it('立体图和平面图里，标记都在画框内', () => {
    for (const { at } of places) for (const pin of [pinOn(overview, at, ...stills['3d'].box), pinOn(planView, at, ...stills['2d'].box)]) {
      expect(pin.x).toBeGreaterThan(3); expect(pin.x).toBeLessThan(97);
      expect(pin.y).toBeGreaterThan(3); expect(pin.y).toBeLessThan(97);
    }
  });
  it('选一处地点，沙盘就转到照片拍摄的方向', () => {
    for (const place of places) {
      const view = viewOf(place), camera = cameraFor(view, box), a = place.heading * Math.PI / 180;
      const here = project(camera, view.target), ahead = project(camera, [view.target[0] + Math.sin(a) * 30, view.target[1], view.target[2] - Math.cos(a) * 30]);
      expect(Math.abs(ahead.x - here.x), place.id).toBeLessThan(.01); // 照片的正前方，在画面里就是正上方
      expect(ahead.y, place.id).toBeLessThan(here.y);
    }
  });
  it('游览路线一站接一站往前走，每一站都踩在路线上', () => {
    const lengths = walk.map((stop) => walked(stop.at));
    expect(lengths).toEqual([...lengths].sort((a, b) => a - b));
    expect(new Set(lengths).size).toBe(walk.length);
    for (const stop of walk) {
      const off = Math.min(...walkPath.slice(1).map(([bx, bz], i) => { const [ax, az] = walkPath[i]!, size = (bx - ax) ** 2 + (bz - az) ** 2, t = Math.max(0, Math.min(1, ((stop.at[0] - ax) * (bx - ax) + (stop.at[1] - az) * (bz - az)) / size)); return Math.hypot(stop.at[0] - ax - t * (bx - ax), stop.at[1] - az - t * (bz - az)); }));
      expect(off, stop.id).toBeLessThanOrEqual(3);
      expect(places.some((place) => place.id === stop.place)).toBe(true);
      expect(viewOfStop(stop).zoom).toBeGreaterThan(2);
    }
  });
});

describe('楼名登记表', () => {
  it('十六栋楼体一栋不少，范围和高度都有效，也都在校园地块里', () => {
    expect(buildings.map((building) => building.no)).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
    const [xs, zs] = [outline.map((point) => point[0]), outline.map((point) => point[1])];
    for (const { no, box: [west, east, north, south], height } of buildings) {
      expect(west, String(no)).toBeLessThan(east); expect(north, String(no)).toBeLessThan(south); expect(height).toBeGreaterThan(5);
      expect(west).toBeGreaterThan(Math.min(...xs)); expect(east).toBeLessThan(Math.max(...xs)); expect(north).toBeGreaterThan(Math.min(...zs)); expect(south).toBeLessThan(Math.max(...zs));
    }
  });
  it('楼名和社团给的名单一字不差', () => {
    expect(Object.fromEntries(namedBuildings.map(({ no, name }) => [no, name]))).toEqual({
      1: '体育馆', 2: '南校区操场', 3: '师生活动综合体', 4: '博闻楼', 5: '三食堂', 6: '超豪2号楼', 7: '超豪4号楼', 8: '德涵1号楼', 9: '德涵3号楼',
      10: '超豪1号楼', 11: '超豪3号楼', 13: '德涵2号楼', 14: '罗山3号楼', 15: '罗山1号楼', 16: '罗山2号楼'
    });
  });
  it('12 号只留楼体：名单里没有它，也不留名称；页面取楼名一律走 namedBuildings', () => {
    expect(buildings.filter((building) => building.hidden).map(({ no, name }) => [no, name])).toEqual([[12, '']]);
    expect(namedBuildings.some((building) => building.no === 12)).toBe(false);
    for (const file of listing('src/components').concat(listing('src/pages'))) expect(readFileSync(resolve(process.cwd(), file), 'utf8'), file).not.toMatch(/import \{[^}]*\bbuildings\b[^}]*\} from '[^']*lib\/(buildings|massing)'/);
  });
  it('没有名称的楼体只登记在 massing.ts，只有画模型和判断点中了谁的脚本引用它，每一页都带的脚本里没有', () => {
    expect(readFileSync(resolve(process.cwd(), 'src/lib/buildings.ts'), 'utf8')).not.toMatch(/no: 12\b|hidden:/);
    const users = ['src/lib', 'src/scripts'].flatMap(listing).filter((file) => /from '[^']*\/massing'/.test(readFileSync(resolve(process.cwd(), file), 'utf8'))).map((file) => file.replace(/\\/g, '/').replace(/^src\//, '')).sort();
    expect(users).toEqual(['scripts/map/flat.ts', 'scripts/map/solid.ts', 'scripts/model.ts', 'scripts/sandbox.ts']);
  });
  it('地方窄时在「几号楼」前面换行；操场的名称落在场地中间，不落在看台上', () => {
    const lines = Object.fromEntries(namedBuildings.map((building) => [building.no, nameLines(building)]));
    expect([lines[6], lines[2], lines[3], lines[1], lines[4]]).toEqual([['超豪', '2号楼'], ['南校区', '操场'], ['师生活动', '综合体'], ['体育馆'], ['博闻楼']]);
    for (const building of namedBuildings) expect(nameLines(building).join('')).toBe(building.name);
    expect(labelSpot(buildings[1]!)).toEqual([186, -572]);
    expect(labelSpot(buildings[3]!)).toEqual([432.5, -431.5]);
  });
  it('旧称呼全站清掉了，也不再给访客看数字编号', () => {
    const text = code();
    for (const old of ['德涵操场', '田径场', '屋顶校名', '红白大楼', '红砖楼宇与广场', '红叶高楼', '路口高楼', '楼号</', '楼位', '楼名待补']) expect(text, old).not.toContain(old);
  });
  it('页面不另外写死称呼，改这一份就全站同步', () => {
    const others = listing('src/components').concat(listing('src/pages'), ['src/lib/campus.ts']).filter((file) => /\.(astro|ts)$/.test(file)).map((file) => readFileSync(resolve(process.cwd(), file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')).join('\n');
    for (const name of Object.values(placeNames)) expect(others, name).not.toContain(name);
  });
  it('页面上不写坐标，也没有视野扇形', () => {
    const text = code(/\.(astro|ts)$/).replace(/\/\*[\s\S]*?\*\//g, '');
    expect(text).not.toMatch(/约\s*X|X\s*[−-]?\d+\s*[，,]\s*Z|站在约/);
    expect(text).not.toMatch(/viewCone|view-cone|data-where/);
  });
});

describe('沙盘素材', () => {
  it('实时白膜要下载的数据都在，合计不超过 700 KB', () => {
    expect(kilobytes(...['campus.bin', 'sun.webp', 'sky.webp', 'colour.webp', 'lamp.webp', 'shadow.webp'].map((name) => `/assets/model/${name}`))).toBeLessThan(700);
  });
  it('实时模型接上之前、或者跑不了时用的白膜图：四种天色各一张，都很轻，与画框同比例；平面图借画册那张', () => {
    const { file, skies, box: [width, height], width: size } = stills['3d'];
    for (const cover of [file, ...Object.values(skies)]) {
      const [w, h] = webpSize(cover);
      expect(w, cover).toBe(size); expect(h / w).toBeCloseTo(height / width, 2);
      expect(kilobytes(cover), cover).toBeLessThan(80);
    }
    expect(webpSize(stills['2d'].file)[0]).toBe(stills['2d'].width);
  });
  it('备选的角度图包已经清干净：没有图，没有代码，也没有对比开关', () => {
    expect(readdirSync(publicFile('/assets/model')).sort()).toEqual(['campus.bin', 'colour.webp', 'dusk-still.webp', 'lamp.webp', 'night-still.webp', 'rain-still.webp', 'shadow.webp', 'sky.webp', 'still.webp', 'sun.webp']);
    expect(existsSync(resolve(process.cwd(), 'src/scripts/model-alt.ts'))).toBe(false);
    expect(code()).not.toMatch(/sandbox-mode|model-alt|data-compare|model\/alt/);
  });
});

describe('地图直达链接', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });
  it('没有随包提供地图时指向说明，不给打不开的链接', () => {
    expect(map3dLink(places[0]!)).toBe('/maps.html#map-release-note');
    expect(map2dLink(places[0]!)).toBe('/maps.html#map-release-note');
  });
  it('集成构建里直接打开那一处，仍在本站', async () => {
    vi.resetModules(); vi.stubEnv('PUBLIC_DEPLOYMENT_MODE', 'integrated');
    const live = await import('../src/lib/campus');
    const plaza = live.places.find((place) => place.id === 'plaza')!;
    expect(live.map3dLink(plaza)).toBe('/campus-maps/3d/#spot=plaza');
    expect(live.map2dLink(plaza)).toBe('/campus-maps/2d/#spot=plaza');
    expect(live.mapLink('3d', { stop: 2 })).toBe('/campus-maps/3d/#route=3');
  });
});

describe('照片登记表', () => {
  it.each(Object.entries(photos) as [string, Photo][])('%s 的三档文件都在，尺寸和登记的一致', (id, photo) => {
    expect(webpSize(photo.src)).toEqual([photo.width, photo.height]);
    for (const [file, width] of [[photo.small, 960], [photo.thumb, 480]] as const) expect(webpSize(file)[0], file).toBe(width);
    expect(photo.alt.length).toBeGreaterThan(5);
    expect(srcset(id as keyof typeof photos)).toContain(`${photo.src} ${photo.width}w`);
  });
  it('停用的素材没有进站：带水印的旧图、卫生间、录制中的画面', () => {
    const files = listing('public').join('\n'), text = code();
    for (const banned of ['campus-gate', '2025-09-24', '2025-03-16_02.03.23', '2025-03-17_00.39.13']) { expect(files).not.toContain(banned); expect(text).not.toContain(banned); }
    // 静态资源一律小写 ASCII 文件名
    expect(listing('public/assets').filter((file) => /[^\x20-\x7e]/.test(file))).toEqual([]);
  });
  it('源码里引用的站内图片都存在', () => {
    const used = new Set([...code().matchAll(/\/assets\/[\w./-]+\.(?:webp|png|jpg|svg|bin|woff2|ttf)/g)].map(([url]) => url));
    expect(used.size).toBeGreaterThan(30);
    expect([...used].filter((url) => !existsSync(publicFile(url)))).toEqual([]);
  });
});
