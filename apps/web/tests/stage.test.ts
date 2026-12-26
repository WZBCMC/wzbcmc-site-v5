import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Frame } from '../src/scripts/model';
import { createStage } from '../src/scripts/stage';

const look = { sun: [1, 1, 1], sky: [1, 1, 1], fill: [1, 1, 1], lamp: [0, 0, 0], clay: [1, 1, 1], exposure: 1, shadow: .2 } as const;
const frame = (az: number, extra: Partial<Frame> = {}): Frame => ({ camera: { target: [0, 0, 0], az, el: 30, scale: 1, x: 0, y: 0, depth: 0 }, look, paint: { colour: 1, focus: [] }, grow: 1, height: 1, hot: 0, hotness: 0, path: 0, ...extra });
const ratio = globalThis.devicePixelRatio;
let clock = 0, az = 0;
const screen = (value: number): void => { Object.defineProperty(globalThis, 'devicePixelRatio', { value, configurable: true, writable: true }); };
const open = (width = 1700, height = 930): { paint(frame: Frame): void; used: number[]; go(count: number, gap: number): void } => {
  const host = document.createElement('div'), used: number[] = [];
  Object.defineProperty(host, 'clientWidth', { value: width }); Object.defineProperty(host, 'clientHeight', { value: height });
  const stage = createStage(host, { draw: (_, __, density) => { used.push(density); }, lamps: () => Promise.resolve(), dispose: () => undefined });
  return { paint: stage.paint, used, go(count, gap) { for (let i = 0; i < count; i++) { clock += gap; stage.paint(frame(az++)); } } };
};
const kinds = (used: readonly number[]): number[] => [...new Set(used)];

beforeEach(() => { vi.useFakeTimers(); clock = 5000; az = 0; screen(1.5); vi.stubGlobal('ResizeObserver', class { observe(): void {} disconnect(): void {} }); vi.spyOn(performance, 'now').mockImplementation(() => clock); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); screen(ratio); });

describe('画面精度', () => {
  it('转动、停下、指着楼、换颜色都是同一个清晰度，画布一次也不重建', () => {
    const { paint, used, go } = open();
    go(60, 8); clock += 900; vi.advanceTimersByTime(900);
    paint(frame(1, { hot: 5, hotness: 1 })); clock += 900; vi.advanceTimersByTime(900);
    for (let i = 0; i < 20; i++) { clock += 8; paint(frame(1, { paint: { colour: i / 20, focus: [] } })); }
    expect(kinds(used)).toEqual([1.5]);
    expect(used).toHaveLength(81); // 停下来也不再补画一张
  });
  it('清晰度不低于屏幕本来的像素数，最高到两倍；窗口特别大时按总像素封顶', () => {
    for (const [dpr, want] of [[1, 1.5], [1.25, 1.5], [1.5, 1.5], [1.75, 1.75], [2, 2], [3, 2]] as const) { screen(dpr); const { used, go } = open(1200, 800); go(1, 16); expect(used, String(dpr)).toEqual([want]); }
    screen(1.5); const { used, go } = open(3000, 1600); go(1, 16); expect(used[0]! ** 2 * 3000 * 1600).toBeCloseTo(4.4e6, -2);
  });
  it('刚开始的几帧慢、中间偶尔卡一下，都不降精度', () => {
    const { used, go } = open();
    go(9, 90); go(60, 8); go(1, 110); go(60, 8); go(1, 119); go(60, 8);
    expect(kinds(used)).toEqual([1.5]);
  });
  it('一直画不过来才退到屏幕本来的像素数，不会再低', () => {
    screen(1); const { used, go } = open();
    go(400, 45);
    expect(kinds(used)).toEqual([1.5, 1]);
  });
  it('画得过来以后，停稳时换回最清晰的；再退一次就要等得更久', () => {
    screen(1); const { used, go } = open();
    const pause = (): void => { clock += 400; vi.advanceTimersByTime(400); };
    go(80, 45); expect(used.at(-1)).toBe(1);
    go(150, 8); expect(used.at(-1)).toBe(1); // 动着的时候不换
    pause(); expect(used.at(-1)).toBe(1.5);
    go(80, 45); expect(used.at(-1)).toBe(1);
    go(150, 8); pause(); expect(used.at(-1)).toBe(1);
    go(80, 8); pause(); expect(used.at(-1)).toBe(1.5);
  });
  it('窗灯的贴图后到：镜头没动也补画一张', () => {
    const draw = vi.fn(), host = document.createElement('div'), stage = createStage(host, { draw, lamps: () => Promise.resolve(), dispose: () => undefined });
    stage.paint(frame(1)); stage.paint(frame(1)); expect(draw).toHaveBeenCalledTimes(1);
    stage.stale(); stage.paint(frame(1)); expect(draw).toHaveBeenCalledTimes(2);
  });
  it('画面没变就不画', () => {
    const { paint, used } = open();
    paint(frame(7)); clock += 16; paint(frame(7)); clock += 16; paint(frame(7));
    expect(used).toHaveLength(1);
  });
});
