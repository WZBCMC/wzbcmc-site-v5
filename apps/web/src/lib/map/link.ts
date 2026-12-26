/**
 * 地图的网址：打开时停在哪里、分享出去别人看到什么。
 *
 * 现在的写法（# 后面，顺序随意，都可以省）：
 *   #spot=plaza          选中一处地点（id 见 places.ts）
 *   #route=3             沿水渠走到第 3 站；只写 #route 从第 1 站开始
 *   #x=436&z=-430&k=1.5  2D：画面中心，k 是一格方块占多少像素（也认 scale=1.5）；中心落在楼上时多一个 y，写明多高
 *   #x=…&z=…&y=…&d=180&h=90&e=35  3D：看着哪一点、离多远、朝哪边（0 = 正北，顺时针）、俯角
 * 两种地图认得同一份参数，缺的自己补。以前两套地图的旧链接也读得懂：
 *   #campus:x:y:z:距离:转角:俯仰:…:perspective（弧度）、#世界;图层;x,y,z;缩放级别
 */
export type MapView = '2d' | '3d';
export interface MapSpot {
  readonly spot?: string; /** 从 0 数起 */ readonly stop?: number;
  readonly x?: number; readonly z?: number; readonly y?: number;
  /** 2D：一格方块占多少像素 */ readonly scale?: number;
  /** 3D：离多远、朝向、俯角（度） */ readonly dist?: number; readonly heading?: number; readonly el?: number;
}
export const viewPath = (view: MapView): string => `/campus-maps/${view}/`;
/** 校园范围外面留一圈，超出的坐标拉回来 */
export const REACH = { west: -240, east: 1060, north: -1010, south: 70 } as const;
const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
const number = (text: string | null | undefined): number | undefined => { if (!text || !/^-?\d+(\.\d+)?(e-?\d+)?$/i.test(text)) return undefined; const value = Number(text); return Number.isFinite(value) ? value : undefined; };
export const round360 = (degrees: number): number => ((degrees % 360) + 360) % 360;
type Loose = { -readonly [K in keyof MapSpot]: MapSpot[K] | undefined };
const put = (spot: Loose): MapSpot => {
  const out = Object.fromEntries(Object.entries(spot).filter(([, value]) => value !== undefined)) as { -readonly [K in keyof MapSpot]: MapSpot[K] };
  if (out.x === undefined || out.z === undefined) { delete out.x; delete out.z; delete out.y; } else { out.x = clamp(out.x, REACH.west, REACH.east); out.z = clamp(out.z, REACH.north, REACH.south); }
  if (out.y !== undefined) out.y = clamp(out.y, -62, 80);
  if (out.scale !== undefined) out.scale = clamp(out.scale, .1, 24);
  if (out.dist !== undefined) out.dist = clamp(out.dist, 4, 2000);
  if (out.heading !== undefined) out.heading = round360(out.heading);
  if (out.el !== undefined) out.el = clamp(out.el, 3, 89);
  return out;
};

/** 读网址 # 后面的部分；空的、认不得的返回 null，照默认的全景打开 */
export function readSpot(hash: string): MapSpot | null {
  let text = hash.replace(/^#/, '');
  try { text = decodeURIComponent(text); } catch { return null; }
  if (!text) return null;
  const old3d = text.split(':'), old2d = text.split(';');
  if (old3d.length >= 7) {
    const [x, y, z, dist, turn, tilt] = old3d.slice(1, 7).map(number);
    if (x === undefined || z === undefined) return null;
    // 旧 3D 地图的俯仰从正上方算起，四分之一圈是平视；自由飞行时距离记成 0
    return put({ x, z, y, dist: dist || undefined, heading: turn === undefined ? undefined : turn * 180 / Math.PI, el: tilt === undefined ? undefined : 90 - tilt * 180 / Math.PI });
  }
  if (old2d.length >= 3) {
    const [x, , z] = old2d[2]!.split(',').map(number), level = number(old2d[3]);
    // 旧 2D 地图第 3 级刚好一格一个像素，每级差一倍
    return x === undefined || z === undefined ? null : put({ x, z, scale: level === undefined ? undefined : 2 ** (level - 3) });
  }
  if (text.startsWith('spot-')) return { spot: text.slice(5) };
  const query = new URLSearchParams(text), get = (name: string): number | undefined => number(query.get(name));
  const spot = query.get('spot') || undefined, stop = query.has('route') ? clamp(Math.round(get('route') ?? 1), 1, 99) - 1 : undefined;
  const found = put({ spot, stop, x: get('x'), z: get('z'), y: get('y'), scale: get('k') ?? get('scale'), dist: get('d'), heading: get('h'), el: get('e') });
  return Object.keys(found).length ? found : null;
}

const short = (value: number, digits = 0): string => String(+value.toFixed(digits));
/** 写成网址 # 后面的部分 */
export function writeSpot(spot: MapSpot): string {
  const parts: string[] = [];
  if (spot.stop !== undefined) parts.push(`route=${spot.stop + 1}`); else if (spot.spot) parts.push(`spot=${spot.spot}`);
  if (spot.x !== undefined && spot.z !== undefined) parts.push(`x=${short(spot.x, 1)}`, `z=${short(spot.z, 1)}`);
  if (spot.y !== undefined) parts.push(`y=${short(spot.y, 1)}`);
  if (spot.scale !== undefined) parts.push(`k=${short(spot.scale, 2)}`);
  if (spot.dist !== undefined) parts.push(`d=${short(spot.dist, 1)}`);
  if (spot.heading !== undefined) parts.push(`h=${short(round360(spot.heading))}`);
  if (spot.el !== undefined) parts.push(`e=${short(spot.el)}`);
  return parts.length ? `#${parts.join('&')}` : '';
}
export const linkTo = (view: MapView, spot: MapSpot = {}): string => viewPath(view) + writeSpot(spot);
