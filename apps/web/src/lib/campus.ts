/**
 * 「方块温商」沙盘的数据：八处地点、单独能选的几栋楼、游览路线、视角。
 * 坐标来自社团自己的 3D 地图，单位是方块（x 向东，z 向南，y 向上），只在内部定位用，页面上不显示。
 * 各处的称呼与楼名在 lib/buildings.ts 里改。
 */
import { namedBuildings, placeNames, type PlaceId } from './buildings';
import { project, type Camera, type Vec3 } from './camera';
import { demoMode, demoMapsEnabled } from './demo';
import { linkTo, viewPath, type MapSpot, type MapView } from './map/link';
import type { PhotoId } from './photos';

export const mapsEnabled = !demoMode || demoMapsEnabled;
const mapFallback = '/maps.html#map-release-note';
export const map2dHref = mapsEnabled ? viewPath('2d') : mapFallback;
export const map3dHref = mapsEnabled ? viewPath('3d') : mapFallback;

export type Point = readonly [x: number, z: number];
/** 沙盘视角。放大倍数以「整座校园刚好放进画框」为 1 */
export interface View { readonly target: Vec3; readonly az: number; readonly el: number; readonly zoom: number }

/** 沙盘里点得中、飞得过去的一处 */
export interface Target {
  /** 网址里的锚点：#spot-… */
  readonly id: string;
  readonly name: string;
  readonly note: string;
  readonly photo: PhotoId;
  /** 标记立在哪里、立多高 */
  readonly at: Vec3;
  /** 照片朝哪边拍的（0 = 正北，顺时针）；沙盘也转到同一个方向 */
  readonly heading: number;
  readonly el: number;
  readonly zoom: number;
  /** 选中时上色的范围，沿楼和道路的边走 */
  readonly area: readonly (readonly Point[])[];
}
/** 八处地点：照片标记、下方名称、地图弹窗都从这里来 */
export interface Place extends Target { readonly id: PlaceId }

const place = (id: PlaceId, rest: Omit<Place, 'id' | 'name'>): Place => ({ id, name: placeNames[id], ...rest });
export const places: readonly Place[] = [
  place('sign', { note: '站在操场上回头，屋顶立着「温州商学院」。', photo: 'roofsign', at: [318, -10, -646], heading: 50, el: 24, zoom: 2.3,
    area: [[[246, -700], [352, -700], [352, -682], [396, -682], [396, -594], [246, -594]]] }),
  place('track', { note: '太阳落到看台背后，草地留下一道光。', photo: 'sunset', at: [186, -57, -572], heading: 262, el: 34, zoom: 1.9,
    area: [[[118, -662], [150, -692], [218, -692], [252, -662], [259, -620], [259, -500], [250, -460], [215, -431], [155, -431], [118, -470], [113, -494], [91, -494], [91, -592], [103, -592], [103, -632], [114, -632]]] }),
  place('courts', { note: '一整片蓝色球场，从高处看最清楚。', photo: 'aerial', at: [22, -57, -528], heading: 100, el: 44, zoom: 2.2,
    area: [[[-38, -536], [14, -580], [24, -615], [63, -615], [82, -562], [88, -478], [-38, -478]]] }),
  place('redwhite', { note: '红白斜纹的外墙，屋顶上还有一块球场。', photo: 'redwhite', at: [6, -26, -402], heading: 270, el: 32, zoom: 2.2,
    area: [[[-60, -480], [66, -480], [76, -444], [76, -350], [80, -324], [-60, -324]]] }),
  place('channel', { note: '一条水渠，两排红叶，一直通到广场。', photo: 'channel', at: [172, -54, -415], heading: 90, el: 36, zoom: 2.4,
    area: [[[106, -442], [298, -442], [298, -390], [106, -390]]] }),
  place('plaza', { note: '穿过绿篱，两翼红砖楼向中间合拢。', photo: 'plaza', at: [436, -13, -430], heading: 90, el: 32, zoom: 1.9,
    area: [[[337, -498], [390, -552], [533, -418], [430, -312], [337, -312]], [[278, -452], [354, -452], [354, -380], [278, -380]]] }),
  place('white', { note: '白墙高楼之间，几株红叶点缀其间。', photo: 'redleaf', at: [10, -57, -222], heading: 0, el: 42, zoom: 1.8,
    area: [[[-136, -298], [118, -298], [118, -234], [104, -212], [104, -154], [-154, -154], [-154, -210]]] }),
  place('pink', { note: '转过路口，整面窗格都染上暖色。', photo: 'tower', at: [226, 11, -258], heading: 225, el: 30, zoom: 1.9,
    area: [[[170, -284], [281, -284], [281, -230], [170, -230]], [[323, -284], [431, -284], [431, -229], [323, -229]], [[264, -208], [376, -208], [376, -154], [264, -154]]] })
];
export const defaultPlace: PlaceId = 'plaza';

/**
 * 八处地点以外的几栋楼：没有照片标记，也不在「八处」里，直接点楼就能选中，镜头飞过去，只留这一栋有颜色。
 * 名称从楼名登记表取，上色的范围就是占地往外放宽 8 格（边缘 6 格是柔和的过渡，楼体才能整个染满）。
 */
const single = (no: number, id: string, rest: Pick<Target, 'note' | 'photo' | 'heading' | 'el' | 'zoom'>): Target => {
  const { name, box: [west, east, north, south], height } = namedBuildings.find((item) => item.no === no)!;
  return { id, name, ...rest, at: [(west + east) / 2, height - 59, (north + south) / 2], area: [[[west - 8, north - 8], [east + 8, north - 8], [east + 8, south + 8], [west - 8, south + 8]]] };
};
export const singles: readonly Target[] = [
  single(5, 'canteen', { note: '屋顶铺着蓝白格子，四周围一圈红砖矮墙。', photo: 'canteen', heading: 300, el: 40, zoom: 2.4 }),
  single(15, 'luoshan-1', { note: '红墙高楼，一道道米色横线绕着楼身。', photo: 'luoshan', heading: 48, el: 40, zoom: 2.6 }),
  single(16, 'luoshan-2', { note: '站在前两栋中间往里看，正对着的就是它。', photo: 'luoshan', heading: 42, el: 32, zoom: 2.6 }),
  single(14, 'luoshan-3', { note: '和 1 号楼隔着小路相望，楼前种满红叶。', photo: 'luoshan', heading: 40, el: 32, zoom: 2.6 })
];
/** 沙盘里能选中的全部；顺序就是着色器里的编号 */
export const targets: readonly Target[] = [...places, ...singles];
export const areas = targets.map((item) => item.area);

const inside = (polygon: readonly Point[], x: number, z: number): boolean => {
  let hit = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [ax, az] = polygon[i]!, [bx, bz] = polygon[j]!;
    if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) hit = !hit;
  }
  return hit;
};
/** 地上这一点属于哪一处 */
export const targetAt = (x: number, z: number): string | undefined => targets.find((_, i) => areas[i]!.some((polygon) => inside(polygon, x, z)))?.id;
/** 这一处里有哪几栋写得出名称的楼 */
export const buildingsIn = (id: string): readonly number[] => namedBuildings.filter(({ box }) => targetAt((box[0] + box[1]) / 2, (box[2] + box[3]) / 2) === id).map(({ no }) => no);

/** 从照片的方向看过去，镜头就在它的反方向 */
export const viewOf = (item: Target): View => ({ target: [item.at[0], (item.at[1] - 58) / 2, item.at[2]], az: -item.heading, el: item.el, zoom: item.zoom });
/** 整座校园：立体看从西往东，平面图正北朝上 */
export const CENTRE: Vec3 = [180, -50, -365];
export const overview: View = { target: CENTRE, az: -70, el: 38, zoom: 1 };
export const planView: View = { target: CENTRE, az: 0, el: 90, zoom: 1 };

/** 校园地块最外面的几个角，用来量「最远的一角有多远」 */
export const outline: readonly Point[] = [[541, -422], [432, -205], [107, 13], [4, 13], [-178, -113], [-33, -530], [224, -746], [336, -746], [388, -693]];

/** 画框：模型只在这块地方里转，不会压到旁边的文字 */
export interface FrameBox { readonly left: number; readonly top: number; readonly width: number; readonly height: number }
/** 任何方向都放得下的宽和高（方块）；第三个数把模型往上提一点，看起来才在正中 */
const FIT = { solid: [850, 610, 22], plan: [730, 770, 0] } as const;
export const cameraFor = (view: View, box: FrameBox): Camera => {
  const t = Math.max(0, Math.min(1, (view.el - 40) / 50)), size = (i: 0 | 1 | 2): number => FIT.solid[i] + (FIT.plan[i] - FIT.solid[i]) * t;
  const scale = Math.min(box.width / size(0), box.height / size(1)) * view.zoom;
  // 放大到某一处时，那一处就在正中，不用再往上提
  const lift = size(2) * Math.max(0, 2 - view.zoom);
  return { target: view.target, az: view.az, el: view.el, scale, depth: (1 - t) / 2300, x: box.left + box.width / 2, y: box.top + box.height / 2 - lift * scale };
};

/** 沿水渠的游览路线：从师生活动综合体门前，过水渠和绿篱，走进博闻楼的庭院 */
export const walkPath: readonly Point[] = [[62, -416], [110, -416], [126, -407.5], [234, -407.5], [241, -411], [291, -411], [299, -401], [331, -401], [339, -411], [374, -411]];
export interface Stop { readonly id: string; readonly photo: PhotoId; readonly name: string; readonly note: string; readonly at: Point; readonly heading: number; readonly el: number; readonly zoom: number; /** 点开对应的地点 */ readonly place: PlaceId }
export const walk: readonly Stop[] = [
  { id: 'walk-1', photo: 'redwhite', name: `${placeNames.redwhite}门前`, note: '从红白斜纹的外墙前出发，转过身就是水渠。', at: [70, -416], heading: 270, el: 30, zoom: 2.7, place: 'redwhite' },
  { id: 'walk-2', photo: 'pool', name: '水渠西端', note: '水从方池里流出来，两排树跟着它走。', at: [134, -408], heading: 90, el: 36, zoom: 3.6, place: 'channel' },
  { id: 'walk-3', photo: 'channel', name: placeNames.channel, note: '左右两排红叶，中间一条水渠，一眼望得到头。', at: [196, -407.5], heading: 90, el: 36, zoom: 3.6, place: 'channel' },
  { id: 'walk-4', photo: 'plaza', name: '绿篱路口', note: '修剪整齐的绿篱，围着路口的花坛。', at: [302, -404], heading: 90, el: 38, zoom: 3.4, place: 'plaza' },
  { id: 'walk-5', photo: 'overlook', name: `${placeNames.plaza}`, note: '两翼向中间合拢，路也走到了头。', at: [374, -411], heading: 90, el: 36, zoom: 2.2, place: 'plaza' }
];
export const viewOfStop = (stop: Stop): View => ({ target: [stop.at[0], -52, stop.at[1]], az: -stop.heading, el: stop.el, zoom: stop.zoom });
/** 走到某一处时，路线画了多长 */
export const walked = ([x, z]: Point): number => {
  let sum = 0, best = Infinity, length = 0;
  for (let i = 1; i < walkPath.length; i++) {
    const [ax, az] = walkPath[i - 1]!, [bx, bz] = walkPath[i]!, size = Math.hypot(bx - ax, bz - az), t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / size ** 2));
    const off = Math.hypot(x - ax - t * (bx - ax), z - az - t * (bz - az));
    if (off < best) { best = off; length = sum + size * t; }
    sum += size;
  }
  return length;
};

/**
 * 没有实时沙盘时的静态图（没有脚本、没有 WebGL2、省流量或显卡掉线）：只留一张很轻的白膜，首页和沙盘共用；
 * 平面图借画册「总平面」里那张上色的。box 是画面装下多少格，bleed 是四周多画的一圈，影子才不会被切断。
 * 白膜这张由 scripts/campus-model.mjs 生成，摆放的比例写在 styles/pins.css 与 campus.css。
 */
export const stills = {
  '3d': { file: '/assets/model/still.webp', /** 别的天色用的，光线和实时画面的白膜一样 */ skies: { dusk: '/assets/model/dusk-still.webp', night: '/assets/model/night-still.webp', rain: '/assets/model/rain-still.webp' }, box: [FIT.solid[0], FIT.solid[1]], bleed: .12, width: 1200 },
  '2d': { file: '/assets/album/plan-color-900.webp', box: [FIT.plan[0], FIT.plan[1]], bleed: 0, width: 900 }
} as const;
/** 静态图上的标记位置（百分比）：没有脚本或显卡不支持时用 */
export const pinOn = (view: View, at: Vec3, width: number, height: number): { x: number; y: number } => {
  const point = project(cameraFor(view, { left: 0, top: 0, width, height }), at);
  return { x: +(point.x / width * 100).toFixed(2), y: +(point.y / height * 100).toFixed(2) };
};

/** 打开地图并停在某一处；没有随包提供地图时去看说明 */
export const mapLink = (view: MapView, spot: MapSpot): string => mapsEnabled ? linkTo(view, spot) : mapFallback;
export const map3dLink = ({ id }: Target): string => mapLink('3d', { spot: id });
export const map2dLink = ({ id }: Target): string => mapLink('2d', { spot: id });
