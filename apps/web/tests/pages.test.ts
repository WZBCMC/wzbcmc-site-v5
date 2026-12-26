import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { photos } from '../src/lib/photos';

const at = (...path: string[]): string => resolve(process.cwd(), ...path), read = (...path: string[]): string => readFileSync(at(...path), 'utf8');
const all = (dir: string): string[] => readdirSync(at('src', dir), { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? all(`${dir}/${entry.name}`) : [`${dir}/${entry.name}`]));
const pages = all('pages').filter((file) => file.endsWith('.astro')), maps = pages.filter((file) => file.includes('campus-maps/')), site = pages.filter((file) => !maps.includes(file));

describe('官网页面和地图页各带各的东西', () => {
  it('两个全屏地图页不带弹窗、不查服务器状态，也不引官网样式', () => {
    expect(maps).toHaveLength(2);
    for (const file of maps) { const text = read('src', file); expect(text, file).toMatch(/<Layout [^>]*chrome=\{false\}/); expect(text, file).not.toContain('site.css'); }
    const layout = read('src/layouts/Layout.astro');
    expect(layout).toContain('chrome = true'); expect(layout).not.toMatch(/pages\.css|chrome\.css/);
    for (const name of ['<ServerDialog', 'server-status']) {
      const place = layout.lastIndexOf(name); expect(place, name).toBeGreaterThan(0);
      expect(layout.slice(0, place).lastIndexOf('{chrome &&'), name).toBeGreaterThan(0);
    }
  });
  it('其余每一页都引共用样式，也没有关掉弹窗', () => {
    expect(site).toHaveLength(12);
    for (const file of site) { const text = read('src', file); expect(text, file).toContain("styles/site.css'"); expect(text, file).not.toContain('chrome={false}'); }
  });
  it('站内链接直接指向 /，不绕 /index.html', () => {
    for (const file of ['pages', 'components', 'layouts', 'lib', 'scripts'].flatMap(all)) expect(read('src', file), file).not.toMatch(/["'`]\/index\.html/);
  });
  it('给人看的文字里没有内部叫法', () => {
    const words = /LiveAtlas|BlueMap|dist-campus-map|\bWorker\b|JSON-LD|\bCWV\b|\bDOM\b/;
    for (const file of [...pages, ...all('components')]) {
      const seen = read('src', file).replace(/^---[\s\S]*?\n---/, '').replace(/<(script|style)\b[\s\S]*?<\/\1>/g, '').replace(/\{\/\*[\s\S]*?\*\/\}|<!--[\s\S]*?-->/g, '');
      expect(seen, file).not.toMatch(words);
    }
  });
});
describe('首屏要下载的东西', () => {
  it('像素字只有一份 WOFF2，预载和样式用同一个网址，旧的 TTF 不再发布', () => {
    const file = at('public/assets/fonts/pixelify/PixelifySans.woff2');
    expect(readFileSync(file).subarray(0, 4).toString()).toBe('wOF2'); expect(statSync(file).size).toBeLessThan(30 * 1024);
    expect(existsSync(at('public/assets/fonts/pixelify/PixelifySans.ttf'))).toBe(false);
    for (const one of ['styles', 'layouts', 'components', 'pages'].flatMap(all)) expect(read('src', one), one).not.toContain('PixelifySans.ttf');
    expect(read('src/styles/fonts.css').match(/PixelifySans\.woff2\?v=/g)).toHaveLength(1);
    expect(read('src/layouts/Layout.astro')).toMatch(/stamped\('\/assets\/fonts\/pixelify\/PixelifySans\.woff2'\)/);
  });
  it('大图都有 1280 像素一档，而且比原图轻', () => {
    let tiers = 0;
    for (const file of readdirSync(at('public/assets/photos')).filter((name) => name.endsWith('-1280.webp'))) {
      const full = at('public/assets/photos', file.replace('-1280', '')); tiers++; if (!existsSync(full)) continue; // 有的照片没有单独的大图
      expect(statSync(at('public/assets/photos', file)).size, file).toBeLessThan(statSync(full).size);
    }
    expect(tiers).toBeGreaterThan(10); expect(JSON.stringify(photos)).toContain('-1280.webp');
  });
});
