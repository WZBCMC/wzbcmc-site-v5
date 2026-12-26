/**
 * 私密链接的结果页。凭证在 <head> 里就从地址栏拿走了（lib/application.ts 的 receiptBoot），这里取来只放在内存变量里。
 * 每种结果的文字都写在 invite-result.astro，这里只切换显示哪一块、用 textContent 填内容，不拼 HTML。
 * 一分钟最多能查 12 次：不自动轮询，手动刷新之间至少隔几秒，被限流时按 Retry-After 等。
 */
import { isToken, lookUp, startedAt, takeHash, timeLeft, type Looked, type Receipt } from '../lib/application';
import { serviceLinks } from '../lib/services';
import { bindCopy } from './copy';
import { onStage } from './prerender';

/** 两次查询至少隔几秒 */
export const GAP = 6;
const when = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

export function initReceipt(root: ParentNode = document): void {
  const card = root.querySelector<HTMLElement>('[data-receipt]');
  const boot = window as Window & { takeReceipt?: () => string | null };
  const found = boot.takeReceipt ? boot.takeReceipt() : takeHash(window);
  if (!card || card.dataset.receiptEnabled !== 'true') return;
  const part = <T extends HTMLElement>(name: string): T => card.querySelector<T>(`[data-receipt-${name}]`)!;
  const refresh = part<HTMLButtonElement>('refresh'), note = part('note'), tools = part('tools'), idle = refresh.textContent ?? '';
  let token = '', busy = false, drift = 0, shown: Receipt | null = null, ticking: ReturnType<typeof setTimeout> | undefined;

  const view = (name: string): void => {
    card.dataset.view = name;
    card.querySelectorAll<HTMLElement>('[data-view-of]').forEach((block) => { block.hidden = block.dataset.viewOf !== name; });
    tools.hidden = !token || ['loading', 'missing', 'broken', 'unknown'].includes(name);
  };
  const say = (text = ''): void => { note.textContent = text; note.hidden = !text; };
  const fill = (name: string, text = ''): void => { card.querySelectorAll(`[data-receipt-${name}]`).forEach((el) => { el.textContent = text; }); };

  /** 剩余时间每半分钟重算一次，不联网。到点以后只提示刷新，结果以服务器为准 */
  const tick = (): void => {
    clearTimeout(ticking);
    if (!shown) return;
    const left = shown.expires - Date.now() - drift;
    fill('left', left > 0 ? timeLeft(left) : '已到期，请刷新');
    if (left > 0) ticking = setTimeout(tick, 30_000);
  };
  const show = (receipt: Receipt | null): void => {
    shown = receipt;
    fill('code', receipt?.code); fill('reason', receipt?.reason);
    fill('until', receipt ? when.format(receipt.expires) : ''); fill('since', receipt ? when.format(startedAt(receipt)) : '');
    const register = part<HTMLAnchorElement>('register');
    if (receipt?.register) register.href = receipt.register; else register.removeAttribute('href');
    register.hidden = !receipt?.register; part('noregister').hidden = !receipt || !!receipt.register;
    tick();
    if (receipt) view(receipt.state);
  };
  const cool = (seconds: number): void => {
    const until = Date.now() + seconds * 1000, count = (): void => {
      const left = Math.ceil((until - Date.now()) / 1000);
      refresh.disabled = busy || left > 0;
      refresh.textContent = left > 0 ? `${left} 秒后可以刷新` : idle;
      if (left > 0) cooling = setTimeout(count, 1000);
    };
    clearTimeout(cooling); count();
  };
  let cooling: ReturnType<typeof setTimeout> | undefined;

  const query = async (): Promise<void> => {
    if (busy || !token) return;
    busy = true; clearTimeout(cooling); refresh.disabled = true; refresh.textContent = '正在查询…'; card.setAttribute('aria-busy', 'true'); say();
    const asked = token;
    let answer: Looked | null = null;
    try { answer = await lookUp(asked, serviceLinks.skin, location.hostname); }
    finally { busy = false; card.removeAttribute('aria-busy'); }
    if (asked !== token) { void query(); return; } // 等的时候又打开了另一条链接
    if (answer.ok === true) { drift = answer.drift; show(answer.receipt); say(`刚刚查过，${new Date().toLocaleTimeString('zh-CN', { hour12: false })}。`); }
    else if (answer.missing) { token = ''; show(null); view('unknown'); }
    else if (shown) say(`${answer.message}下面还是上一次查到的结果。`);
    else { fill('trouble', answer.message); view('trouble'); }
    cool(answer.ok === true ? GAP : Math.max(GAP, answer.wait));
  };
  const open = (value: string | null): void => {
    token = value && isToken(value) ? value : ''; show(null); say();
    if (!token) { view(value === null ? 'missing' : 'broken'); return; }
    view('loading'); void onStage().then(query);
  };

  refresh.addEventListener('click', () => { if (!refresh.disabled) void query(); });
  bindCopy(part<HTMLButtonElement>('copycode'), part('codecopied'), () => shown?.code ?? '', { ok: '已复制邀请码。', fail: '没有复制成功，请选中上面的邀请码手动复制。' });
  bindCopy(part<HTMLButtonElement>('copylink'), part('linkcopied'), () => token && `${location.origin}/invite-result#${token}`, { ok: '已复制这条私密链接，请自己留存。', fail: '没有复制成功，请回到保存链接的地方查看。' });
  // 在同一个标签页里又粘贴了一条私密链接：浏览器不会重新打开页面
  window.addEventListener('hashchange', () => { const next = takeHash(window); if (next !== null) open(next); });
  open(found);
}

initReceipt();
