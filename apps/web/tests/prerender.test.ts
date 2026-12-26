import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const source = (path: string): string => readFileSync(resolve(process.cwd(), 'src', path), 'utf8');
const rules = (): unknown[] => [...document.querySelectorAll('script[type="speculationrules"]')].map((script) => JSON.parse(script.textContent ?? ''));
const hide = (on: boolean): void => { Object.defineProperty(document, 'prerendering', { value: on, configurable: true }); };
let supported = true, mod: typeof import('../src/scripts/prerender');
beforeEach(async () => {
  supported = true; vi.resetModules();
  Object.defineProperty(HTMLScriptElement, 'supports', { value: (type: string) => supported && type === 'speculationrules', configurable: true });
  mod = await import('../src/scripts/prerender');
});
afterEach(() => { Reflect.deleteProperty(HTMLScriptElement, 'supports'); Reflect.deleteProperty(document, 'prerendering'); document.querySelectorAll('script[type="speculationrules"]').forEach((script) => script.remove()); });

describe('校园页在后台提前打开好', () => {
  it('浏览器支持才写规则，同一个网址只说一次；不支持就什么也不做', () => {
    supported = false; expect(mod.prerender('/campus.html')).toBe(false); expect(rules()).toEqual([]);
    supported = true; expect([mod.prerender('/campus.html'), mod.prerender('/campus.html')]).toEqual([true, false]);
    expect(rules()).toEqual([{ prerender: [{ urls: ['/campus.html'], eagerness: 'immediate' }] }]);
  });
  it('人还没看到的时候先等着，露面才往下做；普通打开的页面不用等', async () => {
    await mod.onStage(); expect(mod.unseen()).toBe(false);
    hide(true); let seen = false; const waiting = mod.onStage().then(() => { seen = true; });
    await Promise.resolve(); expect([mod.unseen(), seen]).toEqual([true, false]);
    hide(false); document.dispatchEvent(new Event('prerenderingchange')); await waiting; expect(seen).toBe(true);
  });
  it('每个页面都有一条规则：鼠标停到去校园页的链接上就准备；只管校园页', () => {
    const layout = source('layouts/Layout.astro');
    expect(layout).toContain("{ where: { href_matches: '/campus.html*' }, eagerness: 'moderate' }");
    expect(layout).toContain('type="speculationrules"');
  });
  it('提前打开的页面没人看到时，不算访问、不查服务器状态；露面时先对一次天色', () => {
    expect(source('components/Analytics.astro')).toMatch(/if \(import\.meta\.env\.PROD\) void onStage\(\)\.then/);
    expect(source('scripts/server-status.ts')).toContain('if (unseen()) { void onStage().then(tick); return; }');
    expect(source('lib/sky.ts')).toContain("if(d.prerendering)d.addEventListener('prerenderingchange',function(){t();");
  });
  it('换页的淡入放完才去动显卡：普通打开时先等入场，再建模型；露面以后先等淡入，再染色', () => {
    const sandbox = source('scripts/sandbox.ts');
    expect(sandbox.indexOf('if (!unseen()) await entered(root)')).toBeGreaterThan(0);
    expect(sandbox.indexOf('if (!unseen()) await entered(root)')).toBeLessThan(sandbox.indexOf('await openModel(host'));
    expect(sandbox.indexOf('await onStage(); await entered(root)')).toBeLessThan(sandbox.indexOf('desk.bloom();'));
  });
});

describe('彩排', () => {
  it('校园页要用的几种画法一次一种，画完全部拿掉，读屏听不到', async () => {
    const { rehearse } = await import('../src/scripts/rehearse'), kinds: string[] = [];
    (HTMLImageElement.prototype as { decode?: () => Promise<void> }).decode = () => Promise.resolve();
    const watch = new MutationObserver(() => { const box = document.querySelector('.rehearse'); if (!box) return; expect(box.getAttribute('aria-hidden')).toBe('true'); expect(box.childElementCount).toBeLessThanOrEqual(1); const kind = (box.firstElementChild as HTMLElement | null)?.dataset.kind; if (kind && kinds.at(-1) !== kind) kinds.push(kind); });
    watch.observe(document.body, { childList: true, subtree: true });
    try { await rehearse('/p.webp', '/m.webp'); } finally { watch.disconnect(); delete (HTMLImageElement.prototype as { decode?: unknown }).decode; }
    expect(kinds).toEqual(['fade', 'rise', 'veil', 'card', 'sheet', 'glass', 'photo', 'print', 'tape']);
    expect(document.querySelector('.rehearse')).toBeNull();
    const css = source('styles/home.css'); for (const kind of kinds) expect(css).toContain(`.rehearse [data-kind="${kind}"]`);
  });
});
