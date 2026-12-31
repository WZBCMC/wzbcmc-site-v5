import { servers } from '../lib/services';
import { statusApiEnabled } from '../lib/demo';
import { onStage, unseen } from './prerender';

type Item = { id: string; freshness: 'fresh' | 'stale' | 'unknown'; players: number | null; motd: string; icon: string | null; source: string; observed: number | null };
const unknown = (id: string): Item => ({ id, freshness: 'unknown', players: null, motd: '暂未获取状态，不代表离线', icon: null, source: '', observed: null });
/** 两个服务器各一张 32 KiB 的图标，编码后约 87 KB，再加名称与 MOTD */
const LIMIT = 131_072 + 8192;
/** 接口只给 PNG；32 KiB 编码以后不超过 43,692 个字符，其余一律当作没有图标 */
const ICON = /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/;
const iconOf = (value: unknown): string | null => (typeof value === 'string' && value.length <= 43_716 && ICON.test(value) ? value : null);
const EMBLEM = '/assets/logo-mark-160.webp';

export function parseStatus(value: unknown, now = Date.now()): Item[] {
  const root = value as { items?: unknown } | null;
  const items = root && Array.isArray(root.items) ? root.items : [];
  return servers.map(server => {
    const matches = items.filter((v: unknown) => v && typeof v === 'object' && (v as {id?: unknown}).id === server.id);
    if (matches.length !== 1) return unknown(server.id);
    const v = matches[0] as Record<string, unknown>;
    const observed = typeof v.observed_at === 'string' ? Date.parse(v.observed_at) : NaN;
    const age = now - observed;
    const route = server.routes.find(r => r.id === v.source_route);
    if (!Number.isFinite(observed) || age < 0 || age > 600_000 || !route || v.status !== 'online'
        || !['fresh', 'stale'].includes(String(v.freshness)) || !Number.isInteger(v.players_online)
        || (v.players_online as number) < 0 || (v.players_online as number) > 1_000_000
        || typeof v.motd !== 'string' || v.motd.length > 4096) return unknown(server.id);
    return { id: server.id, freshness: age > 90_000 || v.freshness === 'stale' ? 'stale' : 'fresh',
      players: v.players_online as number, motd: v.motd.slice(0, 500), icon: iconOf(v.icon), source: route.label, observed };
  });
}

export function renderStatus(items: Item[], root: ParentNode = document): void {
  for (const item of items) {
    const label = item.freshness === 'fresh' ? '最近更新' : item.freshness === 'stale' ? '稍早数据' : '状态未知';
    const name = servers.find(server => server.id === item.id)?.name ?? item.id;
    const detail = `${name} · ` + (item.observed === null ? '未获取有效状态，不代表离线' : `${label} · ${item.source} · ${new Date(item.observed).toLocaleTimeString('zh-CN', {hour12: false})}`);
    root.querySelectorAll<HTMLElement>(`[data-server-motd="${item.id}"]`).forEach(el => {
      // 首页状态条空间小，直接写内容；取不到就留空，那一行由 home.css 写上「没取到」
      const plain = 'plain' in el.dataset;
      el.textContent = plain ? (item.observed === null ? '' : item.motd) : `MOTD ${item.motd || '暂无描述'}`;
      if (!plain) el.title = detail;
      const tip = el.closest<HTMLElement>('[data-motd-tip]');
      if (tip && item.observed !== null && item.motd) { tip.dataset.motd = item.motd; tip.tabIndex = 0; }
      else if (tip) { delete tip.dataset.motd; tip.removeAttribute('tabindex'); }
    });
    root.querySelectorAll<HTMLImageElement>(`[data-server-icon="${item.id}"]`).forEach(el => {
      const next = item.icon ?? EMBLEM;
      if (el.getAttribute('src') !== next) el.src = next;
    });
    root.querySelectorAll<HTMLElement>(`[data-server-players="${item.id}"]`).forEach(el => {
      const strong = el.querySelector('strong'), small = el.querySelector('small');
      if (strong) strong.textContent = item.players === null ? '—' : String(item.players);
      if (small) small.textContent = item.freshness === 'fresh' ? '最近更新' : label;
      el.setAttribute('aria-label', `${detail}；${item.players === null ? '人数未知' : `在线人数 ${item.players}`}`);
      el.title = detail;
      el.dataset.freshness = item.freshness;
    });
    root.querySelectorAll<HTMLElement>(`[data-server-observation="${item.id}"]`).forEach(el => { el.textContent = detail; });
    // 信号格与名称旁的短标签。探测成功才有「在线」；取不到一律是未知，不写离线。
    root.querySelectorAll<HTMLElement>(`[data-server-card="${item.id}"]`).forEach(el => {
      el.dataset.state = item.freshness;
      const short = el.querySelector<HTMLElement>('[data-server-label]');
      if (!short) return;
      short.textContent = item.freshness === 'fresh' ? '在线' : label;
      // 窄屏把人数写在这几个字后面（home.css）；数据过期时不写，免得当成现在的人数
      if (item.freshness === 'fresh' && item.players !== null) short.dataset.count = String(item.players);
      else delete short.dataset.count;
    });
  }
}

export function initServerStatus(): () => void {
  if (!document.querySelector('[data-server-motd]')) return () => {};
  let stopped = false, timer: ReturnType<typeof setTimeout> | undefined, controller: AbortController | undefined;
  let payload: unknown = null;
  let nextFetch = 0;
  async function tick(): Promise<void> {
    if (stopped) return;
    if (unseen()) { void onStage().then(tick); return; }
    if (document.hidden) { timer = setTimeout(() => void tick(), 5000); return; }
    renderStatus(parseStatus(payload));
    if (Date.now() >= nextFetch) {
      controller = new AbortController();
      const timeout = setTimeout(() => controller?.abort(), 5000);
      try {
        const response = await fetch('/api/v1/servers', { signal: controller.signal, cache: 'no-store', credentials: 'omit' });
        if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) throw new Error('unavailable');
        const text = await response.text();
        if (text.length > LIMIT) throw new Error('oversized');
        payload = JSON.parse(text);
      } catch { payload = null; }
      finally { clearTimeout(timeout); }
      if (stopped) return;
      renderStatus(parseStatus(payload));
      nextFetch = Date.now() + 30_000;
    }
    timer = setTimeout(() => void tick(), 5000);
  }
  void tick();
  return () => { stopped = true; clearTimeout(timer); controller?.abort(); };
}

/**
 * 什么时候开始问：页面上直接看得到状态（首页、服务器页）就马上问；只有弹窗里才有时，等人指到、走到或点开「服务器地址」的入口再问，别的页面不白花一次请求。
 */
export function watchServers(start: () => () => void = initServerStatus): () => void {
  const dialog = document.getElementById('server-dialog');
  if ([...document.querySelectorAll('[data-server-motd]')].some((el) => !dialog?.contains(el))) return start();
  const waiting = new AbortController();
  let stop = (): void => {};
  const go = (): void => { waiting.abort(); stop = start(); };
  document.querySelectorAll('[data-dialog-open="server-dialog"]').forEach((opener) => {
    for (const type of ['pointerenter', 'focus', 'click']) opener.addEventListener(type, go, { signal: waiting.signal, passive: true });
  });
  return () => { waiting.abort(); stop(); };
}

if (typeof document !== 'undefined' && statusApiEnabled) {
  let cleanup = watchServers();
  window.addEventListener('pagehide', () => cleanup());
  window.addEventListener('pageshow', event => { if (event.persisted) cleanup = watchServers(); });
}
