import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { initMarks, readMarks } from '../src/scripts/marks';

const source = (path: string): string => readFileSync(resolve(process.cwd(), 'src', path), 'utf8');
const tools = '<div data-mark-tools inert><button type="button" role="switch" aria-checked="true">地标<i></i></button></div>';
const host = (): HTMLElement => document.querySelector('[data-marks-host]')!, toggle = (): HTMLButtonElement => document.querySelector('[role="switch"]')!;
const shown = (): [string | null, boolean] => [toggle().getAttribute('aria-checked'), !host().hasAttribute('data-no-pins')];
const hooks: [string, EventListener][] = [], listen = globalThis.addEventListener;
const open = (extra = ''): void => { document.body.innerHTML = `<section data-marks-host ${extra}><ol class="pins"><li></li></ol>${tools}</section>`; initMarks(); };

beforeEach(() => { localStorage.clear(); vi.spyOn(globalThis, 'addEventListener').mockImplementation(((type: string, listener: EventListener, options?: AddEventListenerOptions) => { hooks.push([type, listener]); listen.call(globalThis, type, listener, options); }) as typeof listen); });
afterEach(() => { hooks.splice(0).forEach(([type, listener]) => removeEventListener(type, listener)); vi.restoreAllMocks(); });

describe('模型右下角的地标开关', () => {
  it('第一次来是开着的；拨一下收起，再拨一下回来，状态和画面一致', () => {
    open(); const heard = vi.fn(); host().addEventListener('marks:change', heard);
    expect(shown()).toEqual(['true', true]);
    toggle().click(); expect(shown()).toEqual(['false', false]);
    toggle().click(); expect(shown()).toEqual(['true', true]);
    expect(heard).toHaveBeenCalledTimes(2);
  });
  it('记得上次的选择：重新打开、换到另一页都照旧', () => {
    open(); toggle().click();
    expect(readMarks()).toBe(false);
    open(); expect(shown()).toEqual(['false', false]);
  });
  it('以前「楼名」开关留下的记录不起作用，读到就清掉，地标那一半照旧', () => {
    for (const [old, on] of [['+pins +names', true], ['-pins +names', false], ['+pins -names', true], ['-pins -names', false]] as const) {
      localStorage.setItem('wzbc-marks', old);
      open(); expect(shown(), old).toEqual([String(on), on]);
      expect(localStorage.getItem('wzbc-marks'), old).toBe(on ? '+pins' : '-pins');
      expect(host().hasAttribute('data-tags')).toBe(false);
    }
  });
  it('浏览器不让存东西时照样能用', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); }); vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
    open(); toggle().click(); expect(shown()).toEqual(['false', false]);
  });
  it('没显出来之前键盘走不到：沙盘等模型显出来，首页由外面那层跟着滚动放行', () => {
    const layer = (): HTMLElement => document.querySelector<HTMLElement>('[data-mark-tools]')!;
    open(); expect(layer().inert).toBe(false);
    open('data-sandbox'); expect(layer().inert).toBe(true);
    expect(source('scripts/opening.ts')).toContain('reach(tools, m.tools >= .5)');
    expect(source('scripts/sandbox.ts')).toMatch(/nook\.inert = false/);
  });
  it('两处用的是同一个组件，里面只有一个拨动开关，没有「楼名」按钮', () => {
    for (const file of ['components/HomeOpening.astro', 'components/CampusSandbox.astro']) expect(source(file), file).toContain('<MarkTools />');
    const tool = source('components/MarkTools.astro').replace(/---[\s\S]*?---/, '');
    expect(tool.match(/<button /g)).toHaveLength(1);
    expect(tool).toMatch(/role="switch" aria-checked="true" aria-label="[^"]*地标"/);
    expect(tool).not.toContain('楼名');
    expect(tool).toMatch(/data-mark-tools inert/);
  });
});
