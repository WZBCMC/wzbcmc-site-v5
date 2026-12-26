import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { keepScripts, pinned } from '../scripts/keep-scripts.mjs';
import { sealedPolicy } from '../src/lib/application';

const root = resolve(process.cwd(), 'src');
const files = (dir: string): string[] => readdirSync(resolve(root, dir), { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(`${dir}/${entry.name}`) : [`${dir}/${entry.name}`]));
const source = (path: string): string => readFileSync(resolve(root, path), 'utf8');

describe('访问分析（Microsoft Clarity）', () => {
  it('只在 Analytics.astro 一处引入，由布局决定放不放', () => {
    const users = ['components', 'layouts', 'pages', 'scripts', 'lib'].flatMap(files).filter((file) => /@microsoft\/clarity|clarity\.ms/i.test(source(file)));
    expect(users).toEqual(['components/Analytics.astro']);
    expect(source('layouts/Layout.astro')).toContain('{analytics && <Analytics />}');
  });
  it('要填姓名和学号的领码页、整屏都在动的地图页在构建时就不放；别的页面照旧', () => {
    const off = files('pages').filter((file) => source(file).includes('analytics={false}'));
    expect(off.sort()).toEqual(['pages/404.astro', 'pages/campus-maps/2d/index/index.astro', 'pages/campus-maps/3d/index/index.astro', 'pages/invite-result.astro', 'pages/invite.astro']);
    // 哪天别的页面也收学号或申请资料，要一起关掉
    for (const file of files('pages')) if (/name="(student|studentId|student_id|student-id|displayName|email)"/i.test(source(file))) expect(off, file).toContain(file);
  });
});

describe('私密链接的两个页面', () => {
  const pages = ['pages/invite.astro', 'pages/invite-result.astro'], scripts = ['scripts/apply.ts', 'scripts/receipt.ts', 'scripts/copy.ts', 'lib/application.ts'];
  it('只许连本站：不论谁往网页里插统计脚本，浏览器都会拦下', () => {
    const rules = Object.fromEntries(sealedPolicy.split('; ').map((rule) => [rule.split(' ')[0], rule.split(' ').slice(1)]));
    for (const name of ['default-src', 'script-src', 'connect-src', 'img-src']) { expect(rules[name], name).toContain("'self'"); expect(rules[name]!.join(' '), name).not.toMatch(/https?:|\*/); }
    for (const page of pages) { expect(source(page), page).toContain('http-equiv="Content-Security-Policy" content={sealedPolicy}'); expect(source(page), page).not.toMatch(/<(script|iframe|img|link)[^>]*(src|href)="https?:/); }
  });
  it('结果页不带 Referer；凭证在 <head> 里就收走，早于页面自己的脚本', () => {
    const page = source('pages/invite-result.astro');
    expect(page).toContain('<meta name="referrer" content="no-referrer">');
    expect(page.indexOf('receiptBoot()')).toBeGreaterThan(0); expect(page.indexOf('receiptBoot()')).toBeLessThan(page.indexOf('</Fragment>'));
    expect(source('layouts/Layout.astro')).toContain('<meta name="robots" content="noindex,nofollow">');
  });
  it('脚本不碰存储、Cookie、控制台，不拼 HTML，也不请求别的网站', () => {
    for (const file of [...scripts, ...pages]) expect(source(file), file).not.toMatch(/localStorage|sessionStorage|indexedDB|document\.cookie|console\.|innerHTML|outerHTML|insertAdjacentHTML|sendBeacon|clarity\.|cloudflareinsights/i);
    for (const file of scripts) expect(source(file), file).not.toMatch(/fetch\(['"`]https?:/);
    expect(source('pages/invite-result.astro').match(/set:html/g)).toHaveLength(1); // 只有 <head> 里那一段固定的脚本
  });
});

describe('脚本留在原来的位置执行', () => {
  it('每个脚本标签都带上免改写的标记，放在 src 前面', () => {
    expect(pinned('<script>a()</script>')).toBe('<script data-cfasync="false">a()</script>');
    expect(pinned('<script type="module" src="/x.js"></script>')).toBe('<script data-cfasync="false" type="module" src="/x.js"></script>');
  });
  it('再跑一遍不会重复加；结构化数据不是脚本，不动它', () => {
    const html = '<script>a()</script><script type="application/ld+json">{}</script><p>scripts</p>', once = pinned(html);
    expect(pinned(once)).toBe(once);
    expect(once).toContain('<script type="application/ld+json">');
    expect(once.match(/data-cfasync/g)).toHaveLength(1);
  });
});

describe('首屏的天色按钮', () => {
  it('只有五个天色按钮，不请求别的网站；整块都在一个文件里，首页两处用到它，好撤', () => {
    const demo = source('components/SkyDemo.astro');
    expect([...demo.matchAll(/\['(day|dusk|night|rain|)', '([^']+)'\]/g)].map(([, , name]) => name)).toEqual(['自动', '晴日', '傍晚', '晴夜', '雨天']);
    expect(demo).not.toMatch(/https?:|fetch\(|import\(/);
    expect(source('pages/index.astro').match(/SkyDemo/g)).toHaveLength(3); // 引用那一行里有两个
    for (const file of ['styles', 'lib'].flatMap(files)) expect(source(file), file).not.toMatch(/\.sky-demo|data-pick-sky/);
  });
  it('像素字和主按钮样式的演示没有回来，主按钮是普通文字；验收用的 ?sky= 还在', () => {
    const home = source('pages/index.astro'), all = ['components', 'layouts', 'pages', 'styles', 'scripts', 'lib'].flatMap(files);
    expect(home).toMatch(/<a class="button glass button-main"[^>]*>走进方块温商<\/a>/);
    for (const file of all) expect(source(file), file).not.toMatch(/CtaDemo|PixelName|pixel-name|data-pixel|unifont/i);
    expect(source('lib/sky.ts')).toContain('[?&]sky=');
  });
});

it('地图页面的脚本也在 src 前禁用 Rocket Loader', async () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'map-cf-'));
  try {
    const pages = ['2d','3d'].map(mode => resolve(dir, 'campus-maps', mode));
    for (const page of pages) {
      mkdirSync(page, { recursive: true });
      writeFileSync(resolve(page, 'index.html'), '<script src="/app.js"></script>');
    }
    await keepScripts().hooks['astro:build:done']({ dir: pathToFileURL(dir) });
    for (const page of pages) expect(readFileSync(resolve(page, 'index.html'), 'utf8')).toBe('<script data-cfasync="false" src="/app.js"></script>');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
