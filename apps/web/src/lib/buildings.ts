/**
 * 楼名登记表：全站只在这里改楼名。
 *
 * 沙盘、总平面、画册、首页和地图弹窗都从这份表取字，改一处，所有页面一起变。
 * no 只在程序里用来认模型上的哪一块，页面上不显示，也不要拿它当楼名。
 */
export interface Building {
  readonly no: number;
  /** 正式楼名，由社团提供 */
  readonly name: string;
  /** 占地范围：西、东、北、南四条边线（方块坐标） */
  readonly box: readonly [west: number, east: number, north: number, south: number];
  /** 从地面算起的高度 */
  readonly height: number;
  /** 名称写在哪里（x、z）。不填就写在楼顶正中；操场登记的是看台，名称要落到场地中间 */
  readonly label?: readonly [x: number, z: number];
  /** 地方窄时从第几个字以后换行。带「几号楼」的不用填，会在数字前面换 */
  readonly wrap?: number;
}

/** 页面上看得到名称的楼。没有名称、只负责挡住后面的楼体另外登记在 massing.ts，只有画模型和判断点中了谁的脚本才用得到 */
export const namedBuildings: readonly Building[] = [
  { no: 1, name: '体育馆', box: [258, 380, -688, -606], height: 46 },
  { no: 2, name: '南校区操场', box: [92, 114, -631, -496], height: 16, label: [186, -572], wrap: 3 },
  { no: 3, name: '师生活动综合体', box: [-51, 57, -469, -335], height: 35, wrap: 4 },
  { no: 4, name: '博闻楼', box: [347, 518, -538, -325], height: 47 },
  { no: 5, name: '三食堂', box: [136, 229, -363, -309], height: 21 },
  { no: 6, name: '超豪2号楼', box: [-103, -10, -280, -245], height: 70 },
  { no: 7, name: '超豪4号楼', box: [36, 109, -277, -243], height: 70 },
  { no: 8, name: '德涵1号楼', box: [179, 272, -274, -241], height: 70 },
  { no: 9, name: '德涵3号楼', box: [332, 421, -273, -239], height: 70 },
  { no: 10, name: '超豪1号楼', box: [-143, -20, -209, -167], height: 70 },
  { no: 11, name: '超豪3号楼', box: [21, 94, -200, -166], height: 70 },
  { no: 13, name: '德涵2号楼', box: [273, 366, -198, -165], height: 70 },
  { no: 14, name: '罗山3号楼', box: [-111, -13, -122, -88], height: 72 },
  { no: 15, name: '罗山1号楼', box: [33, 131, -124, -91], height: 72 },
  { no: 16, name: '罗山2号楼', box: [6, 104, -44, -10], height: 72 }
];

const named = (no: number): string => namedBuildings.find((building) => building.no === no)?.name ?? '';
/** 名称分成一两段，窄的地方可以在中间换行：超豪 / 2号楼 */
export const nameLines = ({ name, wrap }: Building): readonly string[] => { const at = wrap ?? name.search(/\d/); return at > 0 ? [name.slice(0, at), name.slice(at)] : [name]; };
/** 名称落在哪一点（x、z） */
export const labelSpot = ({ box, label }: Building): readonly [x: number, z: number] => label ?? [(box[0] + box[1]) / 2, (box[2] + box[3]) / 2];

/**
 * 沙盘上八处地点的称呼。单独一栋楼直接用上面的楼名；几栋楼合成一处的，写清楚是哪几栋；
 * 不是楼的（球场、水渠）只描述看得见的样子。左边的英文名是网址里的锚点（#spot-sign），改名时不要动，旧链接才不会断。
 */
export const placeNames = {
  sign: named(1),
  track: named(2),
  courts: '室外球场',
  redwhite: named(3),
  channel: '水景林荫道',
  plaza: `${named(4)}与广场`,
  white: '超豪1–4号楼',
  pink: '德涵1–3号楼'
} as const;
export type PlaceId = keyof typeof placeNames;

/** 跨河桥那头还在建的新区：地图上整片标出来，不分楼名。称呼用正文字体写，不进标题字体 */
export const northeast = { id: 'northeast', label: '东北在建区', tag: '在建灰模区', note: '过了跨河桥即为在建新区，暂以未上色的灰模呈现。', at: [661, -735] } as const;
