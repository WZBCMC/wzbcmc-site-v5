import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { servers, serviceLinks } from '../src/lib/services';
const source = (path: string): string => readFileSync(resolve(process.cwd(), 'src', path), 'utf8');
describe('022 confirmed service directory and privacy boundary', () => {
  it('contains two logical servers and three routes, not three servers', () => {
    expect(servers.map(s => s.name)).toEqual(['模组服', '复建服']);
    expect(servers.flatMap(s => [...s.routes]).map(r => r.address)).toEqual(['mc.wzbcmc.cn', 'mc-2.wzbcmc.cn', 'build.wzbcmc.cn']);
  });
  it('keeps the approved QQ number and serves both maps from this site', () => {
    expect(serviceLinks.qqGroup).toBe('788564340');
    // Both map exports ship inside this site's own wwwroot, so the map.* hosts are gone.
    const services = source('lib/services.ts');
    expect(services).not.toContain('map.wzbcmc.cn');
    const choices = source('components/MapChoices.astro');
    expect(choices).toContain("'/campus-maps/2d/'");
    expect(choices).toContain("'/campus-maps/3d/'");
    expect(choices).not.toContain('map.wzbcmc.cn');
  });
  it('地图弹窗里能按楼名直接去看：称呼取自同一份登记表，没有地图时改去沙盘', () => {
    const choices = source('components/MapChoices.astro');
    // targets = 八处地点，加上单独能选的三食堂、罗山 1–3 号楼
    expect(choices).toContain('targets.map(');
    expect(choices).toContain('href: map3dLink(place)'); expect(choices).toContain('href: map2dLink(place)'); expect(choices).toContain('href: `/campus.html#spot-${place.id}`');
    expect(choices).not.toMatch(/LiveAtlas|BlueMap/);
    for (const page of ['components/MapDialog.astro', 'pages/maps.astro']) expect(source(page), page).toContain('<MapChoices');
  });
  it('only collects personal information when the claim API is switched on', () => {
    const page = source('pages/invite.astro');
    // Each form is gated on its own switch: the roster claim and the off-campus application never open each other.
    expect(page).toContain('<fieldset disabled={!inviteApiEnabled} aria-describedby="roster-help">');
    expect(page).toContain('<fieldset disabled={!inviteApplicationEnabled} aria-describedby="review-help">');
    expect(page.match(/<fieldset /g)).toHaveLength(2);
    expect(source('scripts/apply.ts')).toContain('[data-apply-enabled="true"]');
    // The switch itself sits behind integrated mode, so a demo build can never reach a live endpoint.
    expect(source('lib/demo.ts')).toContain('inviteApiEnabled = !demoMode');
    const script = source('scripts/invite.ts');
    // The script only binds a form the page has marked enabled, so a demo build stays inert.
    expect(script).toContain('[data-invite-enabled="true"]');
    expect(script).toContain('fetch(');
  });
  it('navigation keeps plain links behind every dialog, so it works without scripts', () => {
    const header = source('components/SiteHeader.astro');
    expect(header).toContain('href="/maps.html" data-dialog-open="map-dialog"'); expect(header).toContain('href="/skin.html" data-dialog-open="skin-dialog"');
  });
  it('top bar is trimmed to four entries plus the join button; campus carries sandbox, album and maps, servers carries addresses and the launcher', () => {
    const header = source('components/SiteHeader.astro'), nav = header.slice(header.indexOf('<nav'), header.indexOf('</nav>'));
    const groups = [...nav.matchAll(/<div class="nav-group" data-nav-group>[\s\S]*?<\/div>/g)].map(([group]) => group), subs = groups.map((group) => /<ul[\s\S]*?<\/ul>/.exec(group)![0]);
    expect(groups).toHaveLength(2);
    const [sub, serverSub] = subs as [string, string];
    const links = (html: string): string[] => [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map(([, href]) => href!);
    expect(links(subs.reduce((rest, list) => rest.replace(list, ''), nav))).toEqual(['/', '/campus.html', '/servers.html', '/skin.html']);
    // 沙盘就在那一页最上面：在别的页面点，走已经在后台打开好的 /campus.html；人已经在那一页时只滚回去，不重新打开
    expect(sub).toContain("<a href={active === 'campus' ? '/campus.html#sandbox' : '/campus.html'}><b>校园沙盘</b>");
    expect(links(sub)).toEqual(['/campus.html#album', '/maps.html']);
    expect(links(serverSub)).toEqual(['/servers.html', '/launcher.html']);
    expect(serverSub).toContain('服务器地址'); expect(serverSub).toContain('启动器介绍与下载');
    // 两个下拉各有自己的 id，箭头按钮指着自己的那一个
    for (const [group, id] of [[groups[0], 'nav-campus'], [groups[1], 'nav-servers']] as const) { expect(group).toContain(`aria-controls="${id}"`); expect(group).toContain(`<ul class="nav-sub" id="${id}">`); }
    expect(header).toContain("const inServers = active === 'launcher' ? 'true' as const : current('servers');");
    expect(links(header.slice(header.indexOf('</nav>')))).toEqual(['/join.html']);
    expect(sub).toContain('校园沙盘'); expect(sub).toContain('校园画册'); expect(sub).toContain('2D·3D 地图');
  });
  it('pages that left the top bar stay reachable', () => {
    const footer = source('components/SiteFooter.astro');
    expect(footer).toContain('href="/school.html"'); expect(source('pages/join.astro')).toContain('/school.html');
    expect(footer).toContain('href={map2dHref}'); expect(footer).toContain('href={map3dHref}');
    for (const page of ['components/SkinChoices.astro', 'pages/servers.astro', 'pages/index.astro']) expect(source(page), page).toContain('/invite.html');
    for (const file of ['components/SiteFooter.astro', 'components/ServerDialog.astro', 'pages/servers.astro', 'pages/skin.astro', 'pages/join.astro', 'pages/index.astro']) expect(source(file), file).toContain('href="/launcher.html"');
    expect(source('pages/index.astro').match(/href="\/campus\.html#album"/g)!.length).toBeGreaterThanOrEqual(2);
    for (const name of ['maps', 'invite', 'school', 'skin', 'servers', 'join', 'launcher']) expect(source(`pages/${name}.astro`).length).toBeGreaterThan(200);
  });
  it('invite page states what the hardened backend really does', () => {
    const page = source('pages/invite.astro');
    expect(page).toContain('name="name" id="invite-name" autocomplete="off" maxlength="30"');
    expect(page).toContain('10 分钟内最多查询 5 次');
    expect(page).toContain('当日假名'); expect(page).toContain('不写姓名，也不写学号和 IP 的原文');
    expect(page).not.toMatch(/maxlength="20"|明文|日志中记录/);
  });
  it('off-campus application says what happens to the data and how to keep the private link', () => {
    const page = source('pages/invite.astro');
    for (const words of ['校外申请资料', '到期自动删除', '结果不会发到邮箱', '关闭页面后无法找回', '10 分钟内最多提交 3 次']) expect(page, words).toContain(words);
    expect(page).not.toContain('用于联系与审核结果通知'); // 没有邮件通知，不能这样写
    for (const page of ['components/SkinChoices.astro', 'pages/index.astro', 'pages/join.astro']) expect(source(page), page).toContain('inviteApplicationEnabled');
  });
  it('joining requirements distinguish gameplay from offline participation', () => {
    const page=source('pages/join.astro'); expect(page).toContain('十月左右'); expect(page).toContain('未填写表格的线上成员无法参与线下活动'); expect(page).toContain('仍可加入线上社群游玩');
  });
});
