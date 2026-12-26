import { areas, outline, type Point } from '../lib/campus';

/**
 * 白膜的上色状态。首页开场的颜色只看滚到哪里，用下面的 dyeAt()，没有状态；沙盘是点出来的，用 createTint()：
 * - 选中一处：那一处留着颜色，其余地方约 450 毫秒里柔和褪回白膜；
 * - 回到全景：颜色从画面中心一格一格推出去，约 700 毫秒铺满；
 * - 中途改主意：每个量都从现在的值接着走，不排队，也不从头再放一遍。
 * 这里只算几个数字，真正的染色在着色器里一次画完（model.ts），不新建材质，也不重画贴图。
 */

export interface Wave {
  /** 从哪里推出去（方块坐标） */ readonly x: number; readonly z: number;
  /** 推到了多远 */ readonly radius: number;
  /** 方格边长（方块）。负数 = 不分格子，柔和地铺开，绝对值是边缘那一圈过渡有多宽 */ readonly cell: number;
  /** 推过的地方有多浓，中途取消时跟着褪掉 */ readonly strength: number;
}
export interface Paint { /** 整座校园的底色：0 = 白膜，1 = 原色 */ readonly colour: number; /** 每处地点单独的浓淡，顺序与 lib/campus.ts 的 places 相同 */ readonly focus: readonly number[]; readonly wave?: Wave | undefined }
export interface Tint {
  /** 只留第 index 处有颜色 */
  only(index: number): void;
  /** 从 (x, z) 往外一格一格染满；reach 是到最远一角的距离 */
  spread(x: number, z: number, cell: number, reach: number): void;
  /** 不分格子，整座一起变：1 = 原色，0 = 白膜 */
  fade(to: 0 | 1): void;
  /** 直接到最终样子：减少动态效果、或打开页面时用 */
  settle(): void;
  /** 走到 time 这一刻，还没走完返回 true */
  step(time: number): boolean;
  read(): Paint;
}

const RISE = 180, FALL = 450;
/** 前沿到了以后，再走多远才整个翻完：先后不齐占 2 到 3 格，高楼晚 28 块；最外面还要让亮边褪掉，再多 2 格。和 model.ts 里的算法对应 */
export const RAGGED = 2.6, LATE = .35;
const ragged = (cell: number): number => cell * RAGGED + 80 * LATE;
const farthest = (corners: readonly Point[], x: number, z: number): number => Math.max(...corners.map(([cx, cz]) => Math.hypot(cx - x, cz - z)));
const smooth = (t: number): number => t * t * (3 - 2 * t);

export function createTint(places: number, { wave: SPREAD = 700, fade: SOFT = 700 }: { wave?: number; fade?: number } = {}): Tint {
  // 以下都是匀速走的进度，显示时才加上缓急：随时掉头也不会跳
  let base = 0, baseTo = 0, only = -1, last = 0, keep = false;
  let wave: { x: number; z: number; cell: number; reach: number; run: number; power: number; on: boolean } | null = null;
  const focus = Array.from({ length: places }, () => 0);
  const toward = (value: number, to: number, rate: number): number => value < to ? Math.min(to, value + rate) : Math.max(to, value - rate);
  const full = (): void => { base = baseTo = 1; wave = null; keep = false; focus.fill(0); };

  return {
    only(index) {
      // 这一处已经整个有颜色（整座都是原色，或者方格全推过去了），就从现有的浓度接着走，不会先暗一下
      const reached = wave && farthest(areas[index]!.flat(), wave.x, wave.z) + ragged(wave.cell) < wave.run * wave.reach ? wave.power : 0;
      focus[index] = Math.max(focus[index] ?? 0, base, reached);
      only = index; baseTo = 0; keep = false;
      if (wave) wave.on = false;
    },
    spread(x, z, cell, reach) {
      only = -1; keep = true; baseTo = base;
      if (base >= 1) { full(); return; }
      if (wave && wave.power > .02) wave.on = true; // 上一次还没褪完，接着往外推
      else wave = { x, z, cell, reach: reach + ragged(cell) + cell * 2, run: 0, power: 1, on: true };
    },
    fade(to) { only = -1; keep = to === 1; baseTo = to; if (wave) wave.on = false; },
    settle() {
      if (wave?.on || baseTo === 1) { full(); return; }
      base = baseTo; wave = null; last = 0;
      focus.forEach((_, i) => { focus[i] = i === only ? 1 : 0; });
    },
    step(time) {
      const gap = Math.min(64, time - (last || time - 16));
      last = time;
      base = toward(base, baseTo, gap / (baseTo > base ? SOFT : FALL));
      focus.forEach((value, i) => { focus[i] = i === only ? toward(value, 1, gap / RISE) : keep ? value : toward(value, 0, gap / FALL); });
      if (wave) {
        wave.power = toward(wave.power, wave.on ? 1 : 0, gap / (wave.on ? RISE : FALL));
        if (wave.on) wave.run = Math.min(1, wave.run + gap / SPREAD);
        if (wave.on && wave.run >= 1 && wave.power >= 1) full(); else if (!wave.on && wave.power <= 0) wave = null;
      }
      if (keep && !wave && base >= 1) full();
      const busy = !!wave || base !== baseTo || focus.some((value, i) => value !== (i === only ? 1 : 0));
      if (!busy) last = 0;
      return busy;
    },
    read() {
      return {
        colour: smooth(base), focus: focus.map(smooth),
        wave: wave ? { x: wave.x, z: wave.z, cell: wave.cell, radius: wave.run * wave.reach, strength: smooth(wave.power) } : undefined
      };
    }
  };
}

/** 一格染多大（方块）：按全景时一个方块占多少像素来挑，让方格在屏幕上大约 11 像素见方，细，但仍看得出是一格一格的 */
export const cellFor = (scale: number): number => { const want = 11 / Math.max(.05, scale); return [4, 6, 8, 10, 12, 16, 20, 24, 32].reduce((best, size) => (Math.abs(size - want) < Math.abs(best - want) ? size : best)); };
/** 柔和铺开时，边缘那一圈过渡有多宽（方块） */
const SOFT_EDGE = 150;
const PALE: Paint = { colour: 0, focus: [] }, FULL: Paint = { colour: 1, focus: [] };
/**
 * 首页开场：颜色从 (x, z) 往外推到哪里，完全由 t（0 到 1）决定，匀速。往回滚时前沿原路收回来，中间没有开关。
 * soft：照片和模型不同机位的天色，不分格子，柔和地铺开。
 */
export const dyeAt = (t: number, x: number, z: number, cell: number, reach: number, soft = false): Paint => {
  if (t <= 0) return PALE;
  if (t >= 1) return FULL;
  const far = reach + (soft ? SOFT_EDGE + 80 * LATE : ragged(cell) + cell * 2);
  return { ...PALE, wave: { x, z, cell: soft ? -SOFT_EDGE : cell, radius: t * far, strength: 1 } };
};
/** 从 (x, z) 到校园最远一角有多远 */
export const reachFrom = (x: number, z: number): number => farthest(outline, x, z);
