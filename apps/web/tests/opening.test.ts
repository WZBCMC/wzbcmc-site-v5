import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beats, moment, type Moment } from '../src/scripts/opening';
import { canRain, createRain } from '../src/scripts/rain';
import { __setReducedMotion } from './setup';

const css = readFileSync(resolve(process.cwd(), 'src/styles/home.css'), 'utf8');
/** 全程滚过几成，从头到尾一小步一小步走 */
const line = Array.from({ length: 251 }, (_, i) => i / 250);
/** 长版式一共滚多少屏 */
const run = Number(/--run: (\d+)svh/.exec(css)![1]) / 100;

describe('首页开场：滚到哪里，画面就是什么样', () => {
  it('没开始滚动时，首屏是完整的照片和文字，白膜一点也没露出来', () => {
    expect(moment(0, 1)).toMatchObject({ text: 1, scrim: 1, photo: 1, turn: 0, words: 0, marks: 0, tools: 0, dye: 0, fly: 0 });
    expect(moment(0, 0)).toMatchObject({ text: 1, photo: 1, model: 0, words: 0 });
  });
  it.each([['同机位（白天、傍晚）', 1], ['其他机位（晴夜、雨天）', 0], ['正在换天色', .5]])('%s：滚到底是整座立起来的校园，标题和标记都在', (_name, field) => {
    expect(moment(1, field)).toMatchObject({ text: 0, scrim: 0, photo: 0, model: 1, turn: 1, fly: 1, grow: 1, dye: 1, words: 1, marks: 1, tools: 1 });
  });
  it('往下滑只会往前走，不会来回闪', () => {
    const down: (keyof Moment)[] = ['text', 'scrim', 'photo'], up: (keyof Moment)[] = ['model', 'turn', 'fly', 'grow', 'lamps', 'dye', 'words', 'marks', 'tools'];
    for (const field of [0, 1]) for (let i = 1; i < line.length; i++) {
      const [a, b] = [moment(line[i - 1]!, field), moment(line[i]!, field)];
      for (const key of down) expect(b[key], `${key} @ ${line[i]}`).toBeLessThanOrEqual(a[key] + 1e-9);
      for (const key of up) expect(b[key], `${key} @ ${line[i]}`).toBeGreaterThanOrEqual(a[key] - 1e-9);
    }
  });
  it('同机位时，大楼化成白膜以前镜头不动，所以楼在原地', () => {
    for (const at of line.filter((value) => value <= beats.fly[0])) expect(moment(at, 1).fly).toBe(0);
    expect(beats.turn[1]).toBeLessThanOrEqual(beats.fly[0]); // 整栋化完才起飞
  });
  it('首屏的字离场以后，新的标题才出现，两层字不会叠在一起', () => { for (const at of line) { const m = moment(at, 1); expect(Math.min(m.text, m.words)).toBe(0); } });
  it('画面只看滚到哪里：每多滚一像素只变一点点，来回滚走的是同一条路，没有开关', () => {
    const steps = Math.round(run * 900), at = (i: number, field: number): Moment => moment(i / steps, field);
    for (const field of [0, .5, 1]) {
      const down = Array.from({ length: steps + 1 }, (_, i) => at(i, field)), up = Array.from({ length: steps + 1 }, (_, i) => at(steps - i, field)).reverse();
      expect(up).toEqual(down);
      for (let i = 1; i <= steps; i++) for (const key of Object.keys(down[0]!) as (keyof Moment)[]) expect(Math.abs(down[i]![key] - down[i - 1]![key]), `${key} @ ${i}px`).toBeLessThan(.02);
    }
  });
  it('化成白膜占将近一半：屏幕 900 高时，滚轮一格（100 像素）最多化开一成半', () => {
    expect(100 / (run * 900) / (beats.turn[1] - beats.turn[0])).toBeLessThan(.15);
  });
  it('第一下滚轮就有反应：滚 40 像素，首屏的字已经看得出在走', () => {
    for (const height of [540, 900, 1440]) expect(moment(40 / (run * height), 1).text, `${height} 高的屏幕`).toBeLessThan(.87);
  });
  it('颜色在镜头停住以前就从中心推出来；全程不超过 1.7 屏，开头结尾都没有空转的一段', () => {
    expect(beats.dye[0]).toBeGreaterThan(beats.turn[1]); expect(beats.dye[0]).toBeLessThan(beats.fly[1]);
    expect(run).toBeLessThanOrEqual(1.7);
    const ends = Object.values(beats).flat();
    expect(Math.min(...ends)).toBe(0); expect(Math.max(...ends)).toBeGreaterThan(.95); expect(Math.max(...ends)).toBeLessThanOrEqual(1);
  });
});

describe('网页端的雨：什么设备上下', () => {
  const device = (changes: Record<string, unknown>): void => { for (const [key, value] of Object.entries(changes)) Object.defineProperty(navigator, key, { value, configurable: true }); };
  afterEach(() => { __setReducedMotion(false); device({ hardwareConcurrency: 8, deviceMemory: undefined, connection: undefined }); });
  it('普通设备下，减少动态效果、省流量、配置很低时不下', () => {
    __setReducedMotion(false); device({ hardwareConcurrency: 8, deviceMemory: 8, connection: undefined });
    expect(canRain()).toBe(true);
    __setReducedMotion(true); expect(canRain()).toBe(false); __setReducedMotion(false);
    device({ connection: { saveData: true } }); expect(canRain()).toBe(false); device({ connection: undefined });
    device({ hardwareConcurrency: 2 }); expect(canRain()).toBe(false); device({ hardwareConcurrency: 8 });
    device({ deviceMemory: 2 }); expect(canRain()).toBe(false);
  });
  it('画布画不了时不留下空画布', () => {
    const layer = document.createElement('div');
    expect(createRain(layer)).toBeNull();
    expect(layer.childElementCount).toBe(0);
  });
  it('照片比屏幕大时（手机上裁掉了两边），画布只盖看得见的那一块', () => {
    const pen = { createLinearGradient: () => ({ addColorStop: vi.fn() }), fillRect: vi.fn() };
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(pen as never), view = document.createElement('div'), layer = view.appendChild(document.createElement('div'));
    const size = (el: HTMLElement, box: Record<string, number>): void => { for (const [key, value] of Object.entries(box)) Object.defineProperty(el, key, { value, configurable: true }); };
    size(view, { clientWidth: 390, clientHeight: 844 }); size(layer, { clientWidth: 1198, clientHeight: 902, offsetLeft: -633, offsetTop: -24 });
    const rain = createRain(layer)!; rain.run(true);
    const { left, top, width, height } = layer.querySelector<HTMLElement>('canvas')!.style;
    expect([left, top, width, height]).toEqual(['633px', '24px', '390px', '844px']);
    rain.dispose(); canvas.mockRestore();
  });
  it('能画时盖在照片上，读屏跳过；停下以后可以收走', () => {
    const pen = { createLinearGradient: () => ({ addColorStop: vi.fn() }), fillRect: vi.fn() };
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(pen as never), layer = document.createElement('div');
    const rain = createRain(layer, [.8, 1])!;
    expect(layer.querySelector('canvas.sky-rainfall')?.getAttribute('aria-hidden')).toBe('true');
    rain.dispose();
    expect(layer.childElementCount).toBe(0);
    canvas.mockRestore();
  });

  describe('下起来以后', () => {
    const setup = () => {
      const pen = { createLinearGradient: () => ({ addColorStop: vi.fn() }), fillRect: vi.fn(), setTransform: vi.fn(), clearRect: vi.fn(), beginPath: vi.fn(), ellipse: vi.fn(), stroke: vi.fn(), drawImage: vi.fn() };
      const queue = new Map<number, FrameRequestCallback>();
      let id = 0, now = 0;
      const spies = [
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(pen as never),
        vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((next) => { queue.set(++id, next); return id; }),
        vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation((which) => { queue.delete(which); })
      ];
      const layer = document.createElement('div').appendChild(document.createElement('div'));
      for (const el of [layer, layer.parentElement!]) for (const [key, value] of Object.entries({ clientWidth: 1069, clientHeight: 917, offsetLeft: 0, offsetTop: 0 })) Object.defineProperty(el, key, { value, configurable: true });
      /** 走几帧，每帧隔多少毫秒；返回最后一帧画了几条雨丝 */
      const play = (frames: number, gap: number): number => {
        for (let i = 0; i < frames; i++) { now += gap; const due = [...queue.values()]; queue.clear(); pen.drawImage.mockClear(); due.forEach((next) => next(now)); }
        return pen.drawImage.mock.calls.length;
      };
      const rain = createRain(layer)!;
      rain.run(true);
      return { pen, queue, layer, rain, play, done: () => { rain.dispose(); spies.forEach((spy) => spy.mockRestore()); } };
    };

    it('流畅的设备上一直下；掉帧先减半，再不行就收走画布，后台也不再画', () => {
      const { queue, layer, rain, play, done } = setup(), full = play(240, 16);
      expect(full).toBeGreaterThan(150);
      const fewer = play(12, 50);
      expect(fewer / full).toBeCloseTo(.5, 1);
      expect(layer.childElementCount).toBe(1);
      play(12, 50);
      expect([layer.childElementCount, queue.size]).toEqual([0, 0]);
      rain.run(true); // 换回这个天色也不再开始
      expect(queue.size).toBe(0);
      done();
    });

    it('中途开了「减少动态效果」：停下并擦掉停在半空的雨丝；平时换天色只停住，随照片淡出', () => {
      const { pen, queue, rain, play, done } = setup();
      play(30, 16); pen.clearRect.mockClear();
      rain.run(false);
      expect([queue.size, pen.clearRect.mock.calls.length]).toEqual([0, 0]);
      rain.run(true); play(30, 16); pen.clearRect.mockClear();
      __setReducedMotion(true);
      rain.run(false);
      expect([queue.size, pen.clearRect.mock.calls.length]).toEqual([0, 1]);
      done();
    });
  });
});
describe('首屏文字的位置', () => {
  it('四种天色共用同一处坐标，换天色时那句话和按钮不挪', () => {
    const plain = css.replace(/\/\*[\s\S]*?\*\//g, ''), rules = [...plain.matchAll(/([^{}]*)\{([^{}]*)\}/g)].map(([, name, body]) => [name!.trim(), body!] as const).filter(([name]) => /\.hero-(side|lead|cta)\b/.test(name) && !name.includes('.button'));
    expect(rules.length).toBeGreaterThan(5); expect(css).toContain('.hero-side { position: absolute; left: var(--m); bottom: var(--side-b); }');
    // 写在某一种天色里的，只许改颜色、粗细和阴影
    const skies = plain.split(/(?=:root:where\(\[data-sky=)/).slice(1).map((part) => part.split('\n}')[0]!);
    expect(skies.length).toBeGreaterThan(3);
    for (const part of skies) for (const [, body] of part.matchAll(/\.hero-(?:side|lead|cta) \{([^}]*)\}/g)) expect(body).not.toMatch(/(?:^|[;\s])(?:top|left|right|bottom|width|margin|font-size|text-align|translate)\s*:/);
  });
});
