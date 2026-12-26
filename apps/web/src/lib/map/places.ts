/**
 * 地图上能找、能点的地方：十五栋写得出名称的楼、八处地点、东北在建区。
 * 称呼、照片、说明全部从 lib/buildings.ts 和 lib/campus.ts 来，这里不另写。没登记名称的楼不会出现在这里。
 */
import { labelSpot, namedBuildings, northeast, type Building } from '../buildings';
import type { Vec3 } from '../camera';
import { places, targetAt, targets, type Target } from '../campus';
import type { PhotoId } from '../photos';

export const GROUND = -60;
/** 3D 里的一个机位：看着哪一点、离多远、朝哪边、俯角 */
export interface Pose { readonly target: Vec3; readonly dist: number; readonly heading: number; readonly el: number }
export interface MapItem {
  readonly id: string; readonly name: string; readonly note: string;
  readonly kind: 'building' | 'place' | 'area';
  /** 楼的编号，只在程序里用 */ readonly no?: number;
  readonly photo?: PhotoId;
  /** 名称写在哪里：地面上的位置，和立体图里写多高 */ readonly at: Vec3;
  /** 斜着看时 at 被前面的楼挡住，2D 改插在这里 */ readonly pin?: Vec3;
  /** 沙盘里对应哪一处 */ readonly spot?: string;
  /** 2D 里把它放大到多宽才看得清（方块） */ readonly span: number;
  /** 站远一点看全貌、凑近了看 */ readonly far: Pose; readonly near: Pose;
}

/** 几栋楼的编号沿用沙盘里的锚点，网址两边通用 */
const SAME: Readonly<Record<number, string>> = { 1: 'sign', 2: 'track', 3: 'redwhite', 5: 'canteen', 14: 'luoshan-3', 15: 'luoshan-1', 16: 'luoshan-2' };
export const idOf = (no: number): string => SAME[no] ?? `b${no}`;
const DORM = 60;
const poses = (building: Building, heading: number, el: number): Pick<MapItem, 'far' | 'near'> => {
  const { box: [west, east, north, south], height } = building, tall = height > DORM, x = (west + east) / 2, z = (north + south) / 2;
  const size = Math.max(east - west, south - north, height);
  return {
    far: { target: [x, GROUND + height * (tall ? .5 : .35), z], dist: Math.round(size * (tall ? 1.75 : 1.6) + 30), heading, el },
    // 宿舍楼凑近看楼身中段的阳台：从南面正对着，稍微往下看
    near: tall ? { target: [x, GROUND + height * .55, south], dist: 26, heading: 0, el: 8 } : { target: [x, GROUND + height * .5, z], dist: Math.round(size * .75 + 14), heading, el: Math.min(el, 24) }
  };
};
/** 博闻楼凑近看的是中庭：站在里面，四面都能转着看 */
const COURT: Readonly<Record<number, Pose>> = { 4: { target: [392, GROUND + 6, -411], dist: 20, heading: 90, el: 14 } };
const of = (id: string): Target => targets.find((target) => target.id === id)!;
const building = (item: Building): MapItem => {
  const { no, name, box: [west, east, north, south], height } = item, [x, z] = labelSpot(item), spot = SAME[no] ?? targetAt((west + east) / 2, (north + south) / 2) ?? '', from = of(spot);
  const field = item.label ? { far: poseOf(from), near: { ...poseOf(from), dist: 120, el: 20 } } : poses(item, height > DORM ? (no % 2 ? 22 : 338) : from.heading, height > DORM ? 20 : from.el);
  return { id: idOf(no), no, name, note: from.note, photo: from.photo, kind: 'building', at: [x, item.label ? GROUND + 4 : GROUND + height + 4, z], spot, span: Math.max(east - west, south - north) * 2.4, ...field, ...(COURT[no] && { near: COURT[no] }) };
};
/** 几处地点沿用沙盘里登记的方向 */
function poseOf(target: Target): Pose {
  return { target: [target.at[0], Math.min(target.at[1], -40), target.at[2]], dist: Math.round(430 / target.zoom), heading: target.heading, el: target.el };
}
/** 超豪四栋围着的空地从西南边看不见，牌子抬到楼顶的高度 */
const PIN: Readonly<Record<string, Vec3>> = { white: [10, 14, -222] };
const place = (target: Target): MapItem => { const far = poseOf(target); return { id: target.id, name: target.name, note: target.note, photo: target.photo, kind: 'place', at: target.at, ...(PIN[target.id] && { pin: PIN[target.id]! }), spot: target.id, span: 420 / target.zoom, far, near: { ...far, dist: Math.round(far.dist * .45), el: Math.max(14, far.el - 14) } }; };

/** 名称登记过的十五栋楼 */
export const buildingItems: readonly MapItem[] = namedBuildings.map(building);
/** 八处地点。其中三处本身就是一栋楼，用的是同一份 */
export const placeItems: readonly MapItem[] = places.map((target) => buildingItems.find((item) => item.id === target.id) ?? place(target));
export const areaItems: readonly MapItem[] = [{
  id: northeast.id, name: northeast.label, note: northeast.note, kind: 'area', at: [northeast.at[0], -20, northeast.at[1]], span: 620,
  far: { target: [northeast.at[0], -45, northeast.at[1]], dist: 460, heading: 45, el: 34 }, near: { target: [northeast.at[0], -45, northeast.at[1]], dist: 190, heading: 45, el: 26 }
}];
export const mapItems: readonly MapItem[] = [...new Set([...placeItems, ...buildingItems, ...areaItems])];
export const itemOf = (id: string | undefined): MapItem | undefined => mapItems.find((item) => item.id === id);

/** 名称里用到的字怎么读。加了新楼名，缺的字补在这里；测试会检查有没有漏 */
const READ: Readonly<Record<string, string>> = Object.fromEntries('体ti 育yu 馆guan 南nan 校xiao 区qu 操cao 场chang 师shi 生sheng 活huo 动dong 综zong 合he 博bo 闻wen 楼lou 三san 食shi 堂tang 超chao 豪hao 号hao 德de 涵han 罗luo 山shan 室shi 外wai 球qiu 水shui 景jing 林lin 荫yin 道dao 与yu 广guang 东dong 北bei 在zai 建jian'.split(' ').map((pair) => [pair[0]!, pair.slice(1)]));
export const reading = (name: string): { readonly full: string; readonly initials: string } => {
  const parts = [...name.toLowerCase()].map((char) => READ[char] ?? (/[a-z0-9]/.test(char) ? char : ''));
  return { full: parts.join(''), initials: parts.map((part) => part[0] ?? '').join('') };
};
/** 字、拼音、首字母都能找。直接连着的排前面，跳着对上的（「超4」「dh1」）排后面 */
const skips = (text: string, query: string): boolean => { let at = 0; for (const char of text) if (char === query[at]) at++; return at === query.length; };
const score = (item: MapItem, query: string): number => {
  const name = item.name.toLowerCase(), { full, initials } = reading(name), at = [name.indexOf(query), initials.indexOf(query), full.indexOf(query)];
  if (at[0]! >= 0) return at[0]!;
  if (at[1]! >= 0) return 20 + at[1]!;
  if (at[2]! >= 0) return 40 + at[2]!;
  return skips(name, query) ? 60 : skips(initials, query) ? 70 : -1;
};
export const findItems = (text: string, items: readonly MapItem[] = mapItems): readonly MapItem[] => {
  const query = text.toLowerCase().replace(/[\s'·–-]+/g, '');
  if (!query) return items;
  return items.map((item) => ({ item, at: score(item, query) })).filter(({ at }) => at >= 0).sort((a, b) => a.at - b.at).map(({ item }) => item);
};
