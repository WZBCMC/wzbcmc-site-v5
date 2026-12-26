/**
 * 模型上的楼名：落在哪里，挤在一起时怎么互相让开。校园沙盘用。
 * 楼名本身登记在 lib/buildings.ts；平时不显示，指着、选中时才写出来（scripts/sandbox.ts）。
 */
import { labelSpot, type Building } from './buildings';
import type { Vec3 } from './camera';

/** 地面的高度（方块坐标） */
export const GROUND = -59;
/** 楼名落在楼顶正中；操场落在场地上 */
export const roofOf = (building: Building): Vec3 => { const [x, z] = labelSpot(building); return [x, GROUND + (building.label ? 2 : building.height), z]; };

export interface Box { x: number; y: number; readonly w: number; readonly h: number }
export type Shift = readonly [x: number, y: number];
const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
/** 楼名可以挪到的位置，由近到远 */
const AROUND = [0, -8, 8, -16, 16, -24, 24, -32, 32, -40, 40].flatMap((x) => [0, -6, 6, -12, 12, -18, 18, -24, 24, -30, 30].map((y) => [x, y, Math.hypot(x, y)] as const)).sort((a, b) => a[2] - b[2]);
/**
 * 楼名互相让开：每个名字在自己屋顶周围挑一个落点，不压别的名字和照片标记，离屋顶近，也尽量留在刚才的位置（was）不乱跳；
 * 绝不挪到离别的楼更近的地方，免得看错楼。
 * 照片标记和顶上的按钮（fixed）不动，只让楼名躲；edges 是屏幕左右两边，名字不会被切掉半截。返回每个名字要挪多少。
 */
export function makeRoom(tags: readonly Box[], fixed: readonly Box[], [left, right]: readonly [number, number], was: readonly (Shift | undefined)[] = []): Shift[] {
  const at = tags.map((tag, i) => ({ ...tag, x: tag.x + (was[i]?.[0] ?? 0), y: tag.y + (was[i]?.[1] ?? 0) }));
  const cover = (x: number, y: number, tag: Box, other: Box): number => {
    const wide = (tag.w + other.w) / 2 + 2 - Math.abs(x - other.x), high = (tag.h + other.h) / 2 + 2 - Math.abs(y - other.y);
    return wide > 0 && high > 0 ? wide * high : 0;
  };
  for (let round = 0, calm = false; round < 3 && !calm; round++) {
    calm = true;
    at.forEach((tag, i) => {
      const home = tags[i]!, [oldX, oldY] = was[i] ?? [0, 0];
      let best = Infinity, bestX = home.x, bestY = home.y;
      for (const [dx, dy, far] of AROUND) {
        if (far * 1.5 >= best) break;
        const x = clamp(home.x + dx, left + tag.w / 2, right - tag.w / 2), y = home.y + dy, own = Math.hypot(x - home.x, dy);
        let cost = own * 1.5 + Math.hypot(x - home.x - oldX, dy - oldY) * .5;
        for (let j = 0; j < tags.length && cost < best; j++) if (j !== i && Math.hypot(x - tags[j]!.x, y - tags[j]!.y) < own + 4) cost += 600;
        for (const other of fixed) cost += cover(x, y, tag, other);
        for (let j = 0; j < at.length && cost < best; j++) if (j !== i) cost += cover(x, y, tag, at[j]!);
        if (cost < best) { best = cost; bestX = x; bestY = y; }
      }
      if (bestX !== tag.x || bestY !== tag.y) { tag.x = bestX; tag.y = bestY; calm = false; }
    });
  }
  return at.map((tag, i) => [tag.x - tags[i]!.x, tag.y - tags[i]!.y] as const);
}
