import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRain, type Rain } from '../src/scripts/rain';

/** 数一数真正画了几次：每画一次会先擦一遍整张画布 */
let clears = 0, tick: FrameRequestCallback | undefined, rain: Rain, now = 1000;
const pen = new Proxy({} as Record<string, unknown>, { get: (kept, name) => name === 'clearRect' ? () => { clears++; } : name === 'createLinearGradient' ? () => ({ addColorStop() {} }) : kept[String(name)] ?? (() => undefined), set: (kept, name, value) => { kept[String(name)] = value; return true; } });
/** 隔 gap 毫秒来一帧，连着来 time 毫秒 */
const play = (gap: number, time: number): void => { for (const end = now + time; now < end;) { now += gap; const run = tick; tick = undefined; run?.(now); } };
const raining = (): boolean => !!document.querySelector('.sky-rainfall');

beforeEach(() => {
  clears = 0; tick = undefined;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(pen as never);
  vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((run) => { tick = run; return 1; });
  vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(() => { tick = undefined; });
  document.body.innerHTML = '<div><div id="sky"></div></div>';
  for (const el of document.querySelectorAll('div')) for (const [name, value] of [['clientWidth', 800], ['clientHeight', 600]] as const) Object.defineProperty(el, name, { value, configurable: true });
  rain = createRain(document.querySelector<HTMLElement>('#sky')!)!; rain.run(true);
});
afterEach(() => { rain.dispose(); vi.restoreAllMocks(); });

describe('网页画的雨', () => {
  it('240 赫兹的屏幕上也只画大约 60 次一秒', () => { play(1000 / 240, 1000); expect(clears).toBeGreaterThan(50); expect(clears).toBeLessThan(75); });
  it('刚打开页面那阵子的卡顿不算，雨还在下', () => { play(50, 1900); play(1000 / 60, 3000); expect(raining()).toBe(true); });
  it('一直画不动就收起来，只留照片', () => { play(45, 9000); expect(raining()).toBe(false); });
  it('停笔以后一帧都不画', () => { play(16, 200); rain.run(false); clears = 0; play(16, 500); expect(clears).toBe(0); });
});
