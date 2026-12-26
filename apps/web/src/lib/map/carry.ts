/** 从一处换到另一处看同一个地方：平面 ↔ 立体，沙盘 → 地图 */
import type { Vec3 } from '../camera';
import { round360, type MapSpot, type MapView } from './link';
import { distFor, toPlane } from './orbit';

/** 换平面、立体。立体换平面用镜头看着的那一点，不是镜头自己站的地方；平面换立体带画面中心过去，要不要抬高由 orbit.ts 的 toPose 决定。
 * lean 是 2D 底图固定的朝向和俯角：带着它过去，立体图一打开就是同一个角度、同样大小 */
export const across = (from: MapSpot, to: MapView, height: number, lean?: Pick<MapSpot, 'heading' | 'el'>): MapSpot => {
  const { x, z, y = 0, scale, dist, heading = 0, el = 45 } = from;
  if (x === undefined || z === undefined) return {};
  if (to === '3d' && lean && dist === undefined && scale) return { ...from, ...lean, dist: distFor(height / scale) };
  if (to === '3d' || dist === undefined) return from;
  return { ...toPlane({ target: [x, y, z], dist, heading, el }, { width: height, height }), ...(from.y !== undefined && { y: from.y }) };
};

interface Stand { readonly target: Vec3; readonly az: number; readonly el: number; readonly zoom: number }
/** 沙盘现在的样子换成地图网址里的机位。没动过就只写地点；自己转过、拖过，就把方向和位置也带上 */
export const fromSandbox = (now: Stand, aim: Stand, picked: Pick<MapSpot, 'spot' | 'stop'>, to: MapView): MapSpot => {
  const still = Math.abs(now.az - aim.az) < 1.5 && Math.abs(now.el - aim.el) < 1.5 && Math.abs(now.zoom / aim.zoom - 1) < .03 && Math.hypot(now.target[0] - aim.target[0], now.target[2] - aim.target[2]) < 2;
  if (still) return picked;
  const [x, , z] = now.target;
  return to === '2d' ? { ...picked, x, z, scale: now.zoom * 1.2 } : { ...picked, x, z, dist: 720 / Math.max(.8, now.zoom), heading: round360(-now.az), el: Math.min(74, now.el) };
};
