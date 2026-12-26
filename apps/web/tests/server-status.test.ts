import { describe, it, expect, afterEach, vi } from 'vitest';
import { parseStatus, renderStatus, initServerStatus, watchServers } from '../src/scripts/server-status';
const now = Date.parse('2026-09-20T00:00:00Z');
const fixture = (changes = {}) => ({items: [{id: 'modded', status: 'online', players_online: 0, motd: '<img src=x onerror=alert(1)>', source_route: 'line-2', freshness: 'fresh', observed_at: new Date(now).toISOString(), ...changes}]});
afterEach(() => { document.body.innerHTML = ''; vi.restoreAllMocks(); });
describe('033 status boundary', () => {
  it('preserves zero, source and one logical count', () => { const result = parseStatus(fixture(), now); expect(result[0].players).toBe(0); expect(result[0].source).toBe('线路二'); expect(result[1].players).toBeNull(); });
  it.each([null, {}, {items: 'wrong'}, {items: [null]}])('invalid root is unknown: %j', value => { expect(parseStatus(value, now).every(v => v.freshness === 'unknown')).toBe(true); });
  it.each([{players_online: -1}, {players_online: '4'}, {players_online: 1.5}, {source_route: 'evil'}, {status: 'offline'}, {observed_at: new Date(now + 1).toISOString()}, {observed_at: new Date(now - 600001).toISOString()}, {motd: null}])('rejects invalid telemetry: %j', changes => { expect(parseStatus(fixture(changes), now)[0].players).toBeNull(); });
  it('enforces freshness independently of server label', () => {
    expect(parseStatus(fixture(), now + 90000)[0].freshness).toBe('fresh');
    expect(parseStatus(fixture(), now + 90001)[0].freshness).toBe('stale');
    expect(parseStatus(fixture(), now + 600000)[0].freshness).toBe('stale');
    expect(parseStatus(fixture(), now + 600001)[0].players).toBeNull();
  });
  it('rejects duplicate logical entries', () => { const data=fixture(); data.items.push(data.items[0]); expect(parseStatus(data, now)[0].players).toBeNull(); });
  it('uses textContent rather than HTML and clears unavailable counts', () => {
    document.body.innerHTML='<p data-server-motd="modded"></p><div data-server-players="modded"><strong></strong><small></small></div><p data-server-observation="modded"></p>';
    renderStatus(parseStatus(fixture(), now)); expect(document.querySelector('img')).toBeNull(); expect(document.querySelector('strong')?.textContent).toBe('0');
    renderStatus(parseStatus(null, now)); expect(document.querySelector('strong')?.textContent).toBe('—');
  });
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAA';
  it.each([null, undefined, 7, 'https://example.com/icon.png', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/png;base64,PHN2Zz4=', 'data:image/png;base64,iVBORw0KGgo"onerror="x', `data:image/png;base64,iVBORw0KGgo${'A'.repeat(43_716)}`])('only accepts a small base64 PNG as icon: %#', icon => { expect(parseStatus(fixture({ icon }), now)[0].icon).toBeNull(); });
  it('swaps in the server icon and falls back to the club emblem', () => {
    document.body.innerHTML = '<img data-server-icon="modded" src="/assets/logo-mark-160.webp"><img data-server-icon="build" src="/assets/logo-mark-160.webp">';
    const icons = () => [...document.querySelectorAll('img')].map(img => img.getAttribute('src'));
    renderStatus(parseStatus(fixture({ icon: PNG }), now)); expect(icons()).toEqual([PNG, '/assets/logo-mark-160.webp']);
    renderStatus(parseStatus(null, now)); expect(icons()).toEqual(['/assets/logo-mark-160.webp', '/assets/logo-mark-160.webp']);
  });
  it('homepage bar: MOTD goes to the tooltip, the count only shows while fresh', () => {
    document.body.innerHTML = '<article data-server-card="modded"><div data-motd-tip><h2>模组服<small data-server-label></small></h2><p data-server-motd="modded" data-plain></p></div></article>';
    const tip = document.querySelector<HTMLElement>('[data-motd-tip]')!, label = document.querySelector<HTMLElement>('small')!, card = document.querySelector<HTMLElement>('article')!;
    renderStatus(parseStatus(fixture({ motd: '欢迎来到模组服 / 今晚八点开荒', players_online: 7 }), now));
    expect([tip.dataset.motd, tip.tabIndex, label.textContent, label.dataset.count, card.dataset.state]).toEqual(['欢迎来到模组服 / 今晚八点开荒', 0, '在线', '7', 'fresh']);
    renderStatus(parseStatus(fixture({ motd: 'x', players_online: 7 }), now + 200_000));
    expect([label.textContent, label.dataset.count]).toEqual(['稍早数据', undefined]);
    renderStatus(parseStatus(null, now));
    expect([tip.dataset.motd, tip.hasAttribute('tabindex'), label.textContent, document.querySelector('p')!.textContent]).toEqual([undefined, false, '状态未知', '']);
  });
  it('accepts an answer with two full-size icons and ignores an oversized one', async () => {
    document.body.innerHTML = '<img data-server-icon="modded"><p data-server-motd="modded"></p>';
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    const icon = `data:image/png;base64,iVBORw0KGgo${'A'.repeat(43_600)}`, body = (extra = '') => JSON.stringify({ items: ['modded', 'build'].map(id => ({ id, status: 'online', players_online: 3, motd: 'ok', source_route: id === 'modded' ? 'line-1' : 'primary', freshness: 'fresh', observed_at: new Date(Date.now() - 1000).toISOString(), icon })), extra });
    const real = globalThis.fetch, ask = async (text: string) => { globalThis.fetch = vi.fn(async () => new Response(text, { headers: { 'content-type': 'application/json' } })) as typeof fetch; const stop = initServerStatus(); await new Promise(resolve => setTimeout(resolve, 10)); stop(); return document.querySelector('img')!.getAttribute('src'); };
    expect(await ask(body())).toBe(icon);
    expect(await ask(body('x'.repeat(60_000)))).toBe('/assets/logo-mark-160.webp');
    globalThis.fetch = real;
  });
  it('asks at once only where the status is on the page itself; elsewhere it waits for the dialog opener', () => {
    const dialog = '<a href="/servers.html" data-dialog-open="server-dialog">地址</a><dialog id="server-dialog"><p data-server-motd="modded"></p></dialog>';
    for (const [body, now] of [[dialog + '<p data-server-motd="modded"></p>', 1], [dialog, 0]] as const) {
      document.body.innerHTML = body; const stop = vi.fn(), start = vi.fn(() => stop), end = watchServers(start); expect(start).toHaveBeenCalledTimes(now);
      const opener = document.querySelector('a')!; for (const type of ['pointerenter', 'focus', 'click']) opener.dispatchEvent(new Event(type)); expect(start).toHaveBeenCalledTimes(1); end(); expect(stop).toHaveBeenCalledTimes(1);
    }
    document.body.innerHTML = dialog; const start = vi.fn(() => () => {}); watchServers(start)(); document.querySelector('a')!.dispatchEvent(new Event('focus')); expect(start).not.toHaveBeenCalled();
  });
  it('HTTP failure stays unknown without unhandled rejection', async () => {
    document.body.innerHTML='<p data-server-motd="modded"></p><div data-server-players="modded"><strong>9</strong><small></small></div>';
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network')));
    const stop=initServerStatus(); await new Promise(resolve => setTimeout(resolve, 10)); stop();
    expect(document.querySelector('strong')?.textContent).toBe('—'); vi.unstubAllGlobals();
  });
});
