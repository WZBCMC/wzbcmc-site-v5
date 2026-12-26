/**
 * 点「走进方块温商」：首页和校园页之间的过场。
 * 照片一格一格化成白膜，镜头退到校园页沙盘的那个位置（opening.ts 的 depart），这时换页；校园页打开时正是同一座白膜，接着从中心染上颜色。
 *
 * 校园页要用的东西提前取好：首屏安顿好以后、或者指到按钮上时就开始，所以平时一点就走，不等。
 * 真没取完，动画放完以后才露出进度条，走的是真实的下载量；取完马上换页，最多等 PATIENCE。等的时候再点一次、或者东西取不到，就直接换页。
 * 减少动态效果、按着 Ctrl / Shift 点、没有脚本时，都是普通链接。省流量和 2G 那样慢的网络不自动提前取，等指到按钮上再说；
 * 总共不到 300 KB，隔着外网常被浏览器估成 3G，这种照常提前取。
 */
import { depart, stay } from './opening';
import { cut, prerender } from './prerender';
import { rehearse } from './rehearse';

/** 动画放完还没取好，再过这么久才显示进度，免得一闪而过；最多等多久 */
const QUIET = 160, PATIENCE = 8000;

/** 打开那一页先要用到的文件：样式、脚本、字体，和沙盘在这种天色下的静态封面。这一页自己预取过的字体已经在手上，不再取第二遍 */
export function neededBy(html: string, base: string, sky = document.documentElement.dataset.sky ?? 'day'): string[] {
  const page = new DOMParser().parseFromString(html, 'text/html'), found = new Set<string>(), here = new URL(base).origin, had = new Set([...document.querySelectorAll<HTMLLinkElement>('link[rel="preload"][as="font"]')].map(({ href }) => href));
  page.querySelectorAll('link[rel="stylesheet"], link[rel="modulepreload"], link[rel="preload"][as="font"], script[type="module"][src], .still-3d > img').forEach((el) => {
    const covers = el instanceof HTMLImageElement ? JSON.parse(el.dataset.skies ?? '{}') as Record<string, string> : {}, file = covers[sky] ?? covers.day ?? el.getAttribute('href') ?? el.getAttribute('src');
    if (!file) return;
    const address = new URL(file, base);
    if (address.origin === here && !had.has(address.href)) found.add(address.href);
  });
  return [...found];
}

export interface Load { /** 取好了没有：0 到 1 */ progress(): number; /** 全部取完；取不到时会拒绝 */ readonly done: Promise<void> }
/** 把 url 这一页和它要用的文件取进浏览器缓存 */
export function load(url: string, get: typeof fetch = fetch): Load {
  const parts: number[] = [0];
  let total = 0;
  const take = async (address: string, index: number): Promise<Blob> => {
    const response = await get(address, { credentials: 'same-origin' });
    if (!response.ok) throw new Error(`没有取到：${address}`);
    const size = Number(response.headers.get('content-length')) || 0, pieces: BlobPart[] = [], reader = response.body?.getReader();
    if (!reader) { const all = await response.blob(); parts[index] = 1; return all; }
    for (let got = 0; ;) {
      const { done, value } = await reader.read();
      if (done) break;
      pieces.push(value); got += value.byteLength;
      parts[index] = size ? Math.min(.98, got / size) : .5; // 压缩过的文件报的是压缩后的大小，读出来会更多
    }
    parts[index] = 1;
    return new Blob(pieces);
  };
  const done = (async () => {
    const files = neededBy(await (await take(url, 0)).text(), url);
    files.forEach((_, i) => { parts[i + 1] = 0; });
    total = parts.length;
    await Promise.all(files.map((file, i) => take(file, i + 1)));
  })();
  done.catch(() => undefined);
  // 还不知道有几个文件时，页面本身算一成
  return { progress: () => (total ? .1 * parts[0]! + .9 * parts.slice(1).reduce((sum, part) => sum + part, 0) / Math.max(1, total - 1) : .1 * parts[0]!), done };
}

/** 普通的左键点击、在本页打开，才由过场接手 */
export const plain = (event: MouseEvent, link: HTMLAnchorElement): boolean => event.button === 0 && !event.defaultPrevented && !(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) && (!link.target || link.target === '_self') && !link.hasAttribute('download');

const wait = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms); });

export function initEnter(go: (url: string) => void = (url) => location.assign(url)): void {
  const link = document.querySelector<HTMLAnchorElement>('a[data-enter]'), panel = document.querySelector<HTMLElement>('[data-enter-progress]');
  if (!link) return;
  const bar = panel?.querySelector<HTMLElement>('[role="progressbar"]'), reduced = matchMedia('(prefers-reduced-motion: reduce)'), roomy = matchMedia('(min-width: 861px) and (hover: hover)');
  const net = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection, thrifty = net?.saveData === true || /2g/.test(net?.effectiveType ?? '');
  let loading: Load | undefined, ready = false, entering = false, timer: ReturnType<typeof setInterval> | undefined;
  const prepare = (): Load => {
    if (loading) return loading;
    const mine = loading = load(link.href);
    // 文件都到了再让浏览器在后台把整页打开好。手机显存紧，等手指按下去再说（Layout 里那条规则）
    mine.done.then(() => { ready = true; if (roomy.matches && !thrifty) prerender(link.href); }, () => { if (loading === mine) loading = undefined; }); // 没取到就算了，下次再试
    return mine;
  };
  const hide = (): void => { clearInterval(timer); if (panel) panel.hidden = true; };
  const reset = (): void => { if (!entering) return; entering = false; hide(); stay(); };
  const show = (now: Load): void => {
    if (!panel || !bar) return;
    const paint = (): void => { const value = Math.round(now.progress() * 100); bar.style.setProperty('--done', String(value / 100)); bar.setAttribute('aria-valuenow', String(value)); };
    paint(); panel.hidden = false; timer = setInterval(paint, 80);
  };

  link.addEventListener('click', (event) => {
    if (!plain(event, link) || reduced.matches) return;
    if (entering) return; // 等不及又点了一次：按普通链接走
    event.preventDefault();
    entering = true;
    const now = prepare(), fetched = now.done.catch(() => undefined);
    void (async () => {
      await depart();
      if (!ready && entering) await Promise.race([fetched, wait(QUIET)]);
      if (!ready && entering && loading) { show(now); await Promise.race([fetched, wait(PATIENCE)]); }
      if (!entering) return;
      hide(); go(link.href);
      setTimeout(reset, 6000); // 换页没成（断网、按了停止）：把首页还原
    })();
  });
  for (const type of ['pointerenter', 'pointerdown', 'focus']) link.addEventListener(type, () => { prepare(); }, { once: true, passive: true }); // 指到、走到按钮上才算真要去，省流量时也从这里开始
  if (!thrifty) document.addEventListener('opening:settled', () => { if ('requestIdleCallback' in window) requestIdleCallback(() => { prepare(); if (roomy.matches && !reduced.matches) void rehearse(); }, { timeout: 4000 }); else setTimeout(prepare, 1500); }, { once: true });
  addEventListener('pageshow', (event) => { if (event.persisted) reset(); });
  // 离场走完时，屏幕上已经是校园页打开的样子：直接换过去，不再叠一层整页的淡入
  addEventListener('pageswap', (event) => { if (entering) cut(event); });
}
if (typeof document !== 'undefined' && document.querySelector('a[data-enter]')) initEnter();
