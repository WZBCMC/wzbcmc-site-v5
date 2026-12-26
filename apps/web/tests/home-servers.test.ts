import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
const source = (path: string): string => readFileSync(resolve(process.cwd(), 'src', path), 'utf8');
describe('023 homepage server board', () => {
  it('renders both servers from the shared directory with one MOTD and population per server', () => {
    const component = source('components/HomeServers.astro');
    expect(component).toContain('servers.map((server)');
    expect(component.match(/data-server-motd=/g)).toHaveLength(1);
    expect(component.match(/data-server-players=/g)).toHaveLength(1);
    expect(component.indexOf('data-server-players=')).toBeGreaterThan(component.indexOf('</ul>'));
  });
  it('replaces the combined address chooser with inline routes and preserves the detail fallback', () => {
    const home = source('pages/index.astro');
    expect(home).toContain('<HomeServers />');
    expect(home).not.toContain('选择服务器地址');
    const component = source('components/HomeServers.astro');
    expect(component).toContain('data-copy={route.address}');
    expect(component).toContain('href="/servers.html" data-dialog-open="server-dialog"');
  });
  it('does not invent telemetry or request a production service', () => {
    const component = source('components/HomeServers.astro');
    expect(component).toContain('查询中');
    expect(component).toContain('<strong>—</strong>');
    expect(component).toContain('不代表零人或离线');
    expect(component).not.toContain('fetch(');
    expect(component).not.toContain('<script');
    expect(component).not.toContain('set:html');
  });
  it('uses the club emblem until a server icon arrives, at one fixed size', () => {
    const component = source('components/HomeServers.astro'), css = source('styles/home.css');
    expect(component).toContain('src="/assets/logo-mark-160.webp" width="44" height="44" alt={`${server.name}图标`} aria-hidden="true" data-server-icon={server.id}');
    expect(component).not.toContain('<ServerSignal');
    expect(css).toContain('.server-icon img { width: 44px; height: 44px; object-fit: cover;');
  });
  it('MOTD: one line on wide screens, tooltip only below 1200px, hidden on phones where the second route folds', () => {
    const css = source('styles/home.css'), rules = (query: string): string => css.slice(css.indexOf(query)).split('\n}')[0]!;
    expect(css).toMatch(/\.home-server-motd \{[^}]*white-space: nowrap;/);
    expect(rules('@media (max-width: 1199px)')).toMatch(/\.home-server-motd \{ position: absolute; width: 1px;/);
    expect(rules('@media (max-width: 700px)')).toContain('.home-server-id[data-motd]::after { display: none; }');
    expect(rules('@media (max-width: 700px)')).toContain('.home-server-routes:not([data-open]) .is-extra { display: none; }');
    expect(source('components/HomeServers.astro')).toContain('data-routes-more aria-expanded="false"');
  });
  it('keeps readable addresses and live copy feedback without duplicating IDs per route', () => {
    const component = source('components/HomeServers.astro');
    expect(component).toContain('<code>{route.address}</code>');
    expect(component).toContain('role="status" aria-live="polite"');
    expect(component).toContain('data-copy-error=');
    expect(component).toContain('data-copy-success=');
  });
});
