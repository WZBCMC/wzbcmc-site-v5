/**
 * 让浏览器在后台先把整个校园页打开好：网页、样式、排版、沙盘的模型全部就绪，点下去只是把它换到前面来，不用再等网络，也不用现排现画。
 * 只有 Chrome、Edge 这一类支持；别的浏览器、省流量或关掉了「预加载网页」时没有任何影响，照普通链接打开。
 * 每个页面的 <head> 里另有一条规则（Layout.astro 的 campusRules）：鼠标停到任何一个去校园页的链接上，就开始准备。
 */
export const canPrerender = (): boolean => typeof HTMLScriptElement === 'function' && (HTMLScriptElement as unknown as { supports?: (type: string) => boolean }).supports?.('speculationrules') === true;

const asked = new Set<string>();
/** 马上开始在后台打开 url。同一个网址只说一次 */
export function prerender(url: string): boolean {
  if (!canPrerender() || asked.has(url)) return false;
  asked.add(url);
  const rules = document.createElement('script');
  rules.type = 'speculationrules';
  rules.textContent = JSON.stringify({ prerender: [{ urls: [url], eagerness: 'immediate' }] });
  document.head.append(rules);
  return true;
}

/** 换页时不做整页的淡入，直接换。跳过以后浏览器会报一个「没做成」，那正是我们要的，接住它 */
export const cut = (event: Event): void => {
  const fade = (event as Event & { readonly viewTransition?: { skipTransition(): void; readonly ready?: Promise<unknown> } | null }).viewTransition;
  fade?.ready?.catch(() => undefined);
  fade?.skipTransition();
};

type Waiting = Document & { readonly prerendering?: boolean };
/** 这一页是不是正在后台准备着，人还没看到 */
export const unseen = (): boolean => typeof document !== 'undefined' && (document as Waiting).prerendering === true;
/**
 * 露面的那一刻直接换过来，不做整页淡入。这样的页面几十毫秒就换好，浏览器有时来不及留下旧页面的快照，淡入垫着的就是一片白，会闪一下。
 * 字和卡片自己会淡进来（campus.css），看着一样柔和，显卡也少一层活。
 */
if (unseen()) addEventListener('pagereveal', cut, { once: true });
/** 等到人真的看到这一页；本来就在看，马上兑现 */
export const onStage = (): Promise<void> => unseen() ? new Promise((done) => { document.addEventListener('prerenderingchange', () => done(), { once: true }); }) : Promise.resolve();
