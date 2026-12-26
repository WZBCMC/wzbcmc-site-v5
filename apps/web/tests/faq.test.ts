import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { namedBuildings } from '../src/lib/buildings';
import { buildings } from '../src/lib/massing';
import { faq } from '../src/lib/faq';
import { launcherBuilds } from '../src/lib/launcher';
import { servers, serviceLinks } from '../src/lib/services';

const read = (path: string): string => readFileSync(resolve(process.cwd(), path), 'utf8'), all = faq.flatMap(({ items }) => items);
const secret = /b12|12\s*号楼|十二号楼/i, inside = /LiveAtlas|BlueMap|dist-campus-map|\bWorker\b|JSON-LD|\bCWV\b|\bDOM\b/;
interface Node { '@type': string | string[]; [key: string]: unknown }
interface Page { file: string; title: string; description: string; crumb: string | null; parent?: string; indexable: boolean }
const seo = createRequire(import.meta.url)(resolve(process.cwd(), '../../infra/seo/optimize.cjs')) as { PAGES: Record<string, Page>; OG_ALT: string; jsonLd(page: Page, html: string): string; headBlock(page: Page, html: string): string; checkCrumbs(page: Page, html: string): void; questions(html: string): { name: string; acceptedAnswer: { text: string } }[]; trail(page: Page): { name: string; item: string }[] };
const safe = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
/** 和 faq.astro 一样的结构 */
const html = all.map(({ q, a, links }) => `<details class="faq-item" data-faq-item><summary><h3 data-faq-q>${safe(q)}</h3></summary><div class="faq-answer"><div data-faq-a>${a.map((part) => `<p>${safe(part)}</p>`).join('')}</div>${links ? `<p class="faq-links">${links.map(([text, href]) => `<a href="${href}">${text}</a>`).join('')}</p>` : ''}</div></details>`).join('');
const graph = (file: string, body = ''): Node[] => (JSON.parse(seo.jsonLd(seo.PAGES[file]!, body)) as { '@graph': Node[] })['@graph'];
const kind = (nodes: Node[], type: string): Node[] => nodes.filter((node) => [node['@type']].flat().includes(type));

describe('常见问题', () => {
  it('六类都有内容，问题不重复，每条都有回答，链接都指向真有的页面', () => {
    expect(faq.map(({ id }) => id)).toEqual(['club', 'server', 'skin', 'launcher', 'campus', 'privacy']);
    expect(new Set(all.map(({ q }) => q)).size).toBe(all.length);
    for (const { q, a, links = [] } of all) {
      expect(q).toMatch(/？$/); expect(a.length, q).toBeGreaterThan(0); for (const part of a) expect(part.trim(), q).toMatch(/[。！]$/);
      for (const [, href] of links) if (href.startsWith('/') && !href.startsWith('/campus-maps/')) expect(existsSync(resolve(process.cwd(), 'src/pages', href.slice(1).replace(/\.html.*$/, '.astro'))), href).toBe(true);
    }
  });
  it('没有内部叫法和不公开的楼，也不写死游戏版本', () => {
    const text = JSON.stringify(faq); expect(text).not.toMatch(secret); expect(text).not.toMatch(inside); expect(text).not.toMatch(/\b1\.\d{2}(\.\d)?\b/);
  });
  it('页面上留着给搜索引擎取字的记号', () => { for (const mark of ['data-faq-item', 'data-faq-q', 'data-faq-a']) expect(read('src/pages/faq.astro')).toContain(mark); });
});
describe('写给搜索引擎的那一份', () => {
  it('问答和网页上看到的一字不差；取不到就报错', () => {
    expect(seo.questions(html).map(({ name, acceptedAnswer }) => [name, acceptedAnswer.text])).toEqual(all.map(({ q, a }) => [q, a.join('\n')]));
    expect(() => seo.questions('<main></main>')).toThrow(); expect(kind(graph('faq.html', html), 'FAQPage')).toHaveLength(1);
  });
  it('地图、启动器、领邀请码三页是三级面包屑，和页面上的一致', () => {
    const names = (file: string): string => seo.trail(seo.PAGES[file]!).map(({ name }) => name).join('/');
    expect([names('maps.html'), names('launcher.html'), names('invite.html')]).toEqual(['首页/方块温商/校园地图', '首页/服务器/启动器', '首页/皮肤站/领取邀请码']);
    for (const page of Object.values(seo.PAGES)) if (page.crumb && page.file !== 'campus.html') expect(read(`src/pages/${page.file.replace('.html', '.astro')}`), page.file).toContain(`crumb="${page.crumb}"`);
    expect(read('src/components/CampusSandbox.astro')).toMatch(/<nav class="breadcrumb"[^>]*><a href="\/">首页<\/a><span aria-hidden="true">›<\/span><span aria-current="page">方块温商<\/span><\/nav>/);
  });
  it('可收录的内页少了面包屑，或者和登记的不一样，都会报错', () => {
    const page = seo.PAGES['campus.html']!, nav = (name: string): string => `<nav class="breadcrumb" aria-label="面包屑"><a href="/">首页</a><span aria-hidden="true">›</span><span aria-current="page">${name}</span></nav>`;
    expect(() => seo.checkCrumbs(page, nav('方块温商'))).not.toThrow(); expect(() => seo.checkCrumbs(page, nav('校园'))).toThrow('不一致'); expect(() => seo.checkCrumbs(page, '<main></main>')).toThrow('没有面包屑');
    expect(() => seo.checkCrumbs(seo.PAGES['index.html']!, '')).not.toThrow();
  });
  it('分享卡片只给可收录的页面，图片说明写的是图里的画面', () => {
    expect(seo.OG_ALT).toBe('Minecraft 中复建的温州商学院校园全景');
    for (const file of ['index.html', 'campus.html', 'maps.html', 'servers.html']) {
      const head = seo.headBlock(seo.PAGES[file]!, ''); for (const key of ['property="og:image:alt"', 'name="twitter:image:alt"']) expect(head, file).toContain(`<meta ${key} content="${seo.OG_ALT}">`);
      expect((kind(graph(file), 'WebPage')[0]!.primaryImageOfPage as { caption: string }).caption).toBe(seo.OG_ALT);
    }
    for (const file of ['invite-result.html', '404.html']) { const head = seo.headBlock(seo.PAGES[file]!, ''); expect(head).toContain('noindex'); expect(head, file).not.toMatch(/og:|twitter:|rel="canonical"/); }
  });
  it('标题在手机上两行放得下', () => {
    const wide = (text: string): number => [...text].reduce((sum, char) => sum + (char.charCodeAt(0) > 0x2e7f ? 18 : 10), 0);
    for (const { title, file } of Object.values(seo.PAGES)) expect(wide(title), file).toBeLessThanOrEqual(560);
  });
  it('启动器两个版本跟着登记表走，免费，不编评分', () => {
    const shown = Object.entries(launcherBuilds).map(([id, { version, size, download }]) => `<article id="${id}">${version} ${size} ${download}</article>`).join(' '), nodes = graph('launcher.html', shown), apps = kind(nodes, 'SoftwareApplication');
    expect(apps.map((app) => [app.softwareVersion, app.fileSize, app.datePublished, app.downloadUrl])).toEqual(Object.values(launcherBuilds).map(({ version, size, date, download }) => [version.slice(1), size, date, download]));
    expect(JSON.stringify(apps)).not.toMatch(/aggregateRating|"review"/); expect(() => graph('launcher.html', '')).toThrow(); expect(() => graph('launcher.html', shown.replace('id="macos"', ''))).toThrow('#macos');
    const ids = ['windows', 'macos'].map((id) => `https://www.wzbcmc.cn/launcher.html#${id}`); expect(apps.map((app) => app['@id'])).toEqual(ids); expect(apps.map(({ url }) => url)).toEqual(ids); expect(kind(nodes, 'WebPage')[0]!.mainEntity).toEqual(ids.map((id) => ({ '@id': id })));
    for (const id of ['windows', 'macos']) expect(read('src/pages/launcher.astro')).toContain(`get-card" id="${id}"`);
  });
  it('校园只列十五栋有名称的楼', () => {
    for (const file of ['campus.html', 'maps.html']) {
      const nodes = graph(file), [campus] = kind(nodes, 'Place'); expect((campus!.containsPlace as { name: string }[]).map(({ name }) => name)).toEqual(namedBuildings.map(({ name }) => name));
      expect(kind(nodes, 'WebApplication')).toHaveLength(2); expect(kind(nodes, 'WebPage')[0]!.about).toEqual({ '@id': campus!['@id'] });
    }
    const [campus, maps] = ['campus.html', 'maps.html'].map((file) => graph(file)), shared = (nodes: Node[]): Node[] => [...kind(nodes, 'Place'), ...kind(nodes, 'WebApplication')];
    expect(shared(campus!)).toEqual(shared(maps!)); // 同一个 @id 在两页里说的是同一件事
    const [place] = kind(campus!, 'CreativeWork'); expect(place).not.toHaveProperty('address'); expect(place).not.toHaveProperty('geo'); expect(kind(campus!, 'WebPage')[0]!.mainEntity).toEqual({ '@id': place!['@id'] });
    expect(kind(maps!, 'WebPage')[0]!.mainEntity).toEqual(kind(maps!, 'WebApplication').map((app) => ({ '@id': app['@id'] })));
    const inside = place!.containsPlace as { '@id': string }[]; expect(new Set(inside.map((item) => item['@id'])).size).toBe(15);
    expect(namedBuildings).toHaveLength(15); expect(buildings.length).toBeGreaterThan(15);
  });
  it('每页的标题和描述都没有内部叫法，WebPage 里没有不合规的 robots', () => {
    expect(Object.values(seo.PAGES).filter(({ indexable }) => indexable)).toHaveLength(10);
    for (const page of Object.values(seo.PAGES)) {
      expect(page.title + page.description).not.toMatch(inside); expect(page.description).not.toMatch(secret);
      if (page.file === 'faq.html' || page.file === 'launcher.html') continue;
      expect(kind(graph(page.file), 'WebPage')[0]).not.toHaveProperty('robots');
    }
  });
});
describe('llms.txt', () => {
  const text = read('public/llms.txt');
  it('地址、群号、楼名和页面都和站内一致', () => {
    for (const { routes } of servers) for (const { address } of routes) expect(text).toContain(address);
    expect(text).toContain(serviceLinks.qqGroup); expect(text).toContain(serviceLinks.email);
    for (const { name } of namedBuildings) expect(text).toContain(name);
    for (const page of Object.values(seo.PAGES).filter(({ indexable }) => indexable)) expect(text).toContain(`(https://www.wzbcmc.cn/${page.file === 'index.html' ? '' : page.file})`);
    for (const view of ['2d', '3d']) expect(text).toContain(`https://www.wzbcmc.cn/campus-maps/${view}/`);
  });
  it('没有不公开的楼和内部叫法', () => { expect(text).not.toMatch(secret); expect(text).not.toMatch(inside); });
});
