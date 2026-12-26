'use strict';
/*
 * WZBC Demo 01 —— SEO 后处理补丁（不改动 apps/web 源码）
 *
 * 用途：在 infra/demo/package.cjs 产出 release 之后运行，对 wwwroot 内的
 * 静态 HTML 做上线级 SEO 增强，并生成 robots.txt / sitemap.xml / og 封面图。
 *
 * 具体做这几件事：
 *   1. 解除 demo 的收录限制：去掉 <meta robots noindex,nofollow>，改为可收录。
 *   2. 补齐元数据：canonical、Open Graph、Twitter Card（只给可收录的页面）、apple-touch-icon。
 *   3. 注入结构化数据（JSON-LD）：每页都有 Organization / WebSite / WebPage，内页加
 *      BreadcrumbList；启动器页加 SoftwareApplication，常见问题页加 FAQPage，
 *      校园页和地图页加同一份复建校园（#campus）与两张地图的 WebApplication。
 *      版本号、楼名从 apps/web/src/lib 里取，问答从做好的网页里取，这里不另抄一份。
 *   4. 修可索引性细节：首页 h1 补可读文本、站内 /index.html 归一为 /、
 *      标题与 description 补全、robots.txt 与 sitemap.xml。
 *
 * 用法：node infra/seo/optimize.cjs <wwwroot 绝对路径>
 */

const fs = require('node:fs');
const path = require('node:path');

const LIB = path.join(__dirname, '..', '..', 'apps', 'web', 'src', 'lib');
const { launcherRepo, launcherBuilds } = require(path.join(LIB, 'launcher.ts'));
const { namedBuildings } = require(path.join(LIB, 'buildings.ts'));

const SITE = 'https://www.wzbcmc.cn';
const SITE_NAME = 'WZBC MC · 温州商学院 Minecraft 社团';
const ORG_NAME = '温州商学院 Minecraft 社团';
const ORG_ALT = ['WZBC MC', '温商MC', 'WZBC Minecraft Club'];
const EMAIL = 'wzbcminecraftclub@163.com';
const BILIBILI = 'https://space.bilibili.com/3546555372013692';
const SKIN_SITE = 'https://skin.wzbcmc.cn/';
const SCHOOL = 'https://www.wzbc.edu.cn/';
const MUA = 'https://www.mualliance.cn/';
const LOGO = `${SITE}/assets/logo-symbol.png`;
const OG_IMAGE = `${SITE}/assets/og-cover.jpg`;
const OG_SRC = 'assets/campus-wide.webp';
// 各页共用同一张分享图，说明写图里有什么，不写页面讲什么
const OG_ALT = 'Minecraft 中复建的温州商学院校园全景';

// 每页 SEO 数据。canonical 由 file 推导：index.html -> /
// crumb 是面包屑里的本页名，parent 是上一级，两样都要和页面上看到的面包屑一致（对不上会报错）
const PAGES = {
  'index.html': {
    file: 'index.html',
    title: '温州商学院 Minecraft 社团官网 · 温商MC WZBC MC',
    description:
      '温州商学院 Minecraft（我的世界）社团官网：介绍按一格方块一米复建的校园，提供 Java 版模组服与复建服地址、2D 与 3D 校园地图、皮肤站邀请码、启动器下载和加入方式，均可在对应页面查看。',
    crumb: null,
    indexable: true,
  },
  'campus.html': {
    file: 'campus.html',
    title: '方块温商｜温州商学院 Minecraft 校园复建',
    description:
      '方块温商是温州商学院 Minecraft 社团的校园复建项目，按一格方块一米还原教学楼、宿舍、操场和水渠。可以转动校园沙盘，沿水渠查看复建实景和社员截图，并打开 2D、3D 校园地图游览。',
    crumb: '方块温商',
    indexable: true,
  },
  'servers.html': {
    file: 'servers.html',
    title: '温商MC 服务器地址｜Java 模组服与复建服',
    description:
      '温商MC 仅支持 Minecraft Java 版。模组服两条线路通往同一服务器，复建服独立运行，版本以 QQ 群公告为准。本页列出温州商学院 Minecraft 社团的服务器地址、账号要求、服务器规则和申诉方式。',
    crumb: '服务器',
    indexable: true,
  },
  'launcher.html': {
    file: 'launcher.html',
    title: 'WZBC-Launcher 下载｜Windows 与 macOS',
    parent: 'servers.html',
    description:
      'WZBC-Launcher 支持 Windows 10/11 x64 与 macOS 14 以上的 Apple 芯片电脑，是温州商学院 Minecraft 社团维护的免费 Java 版启动器。支持正版与皮肤站登录、安装模组和整合包，附首次打开步骤与许可说明。',
    crumb: '启动器',
    indexable: true,
  },
  'join.html': {
    file: 'join.html',
    title: '加入温州商学院 Minecraft 社团｜温商MC',
    description:
      '加入 QQ 群 788564340 即可参与温州商学院 Minecraft 社团的线上交流；正式社团登记和线下活动资格，以每年十月左右的校内招新大会为准。不收费、不要求基础，联系邮箱 wzbcminecraftclub@163.com。',
    crumb: '加入社团',
    indexable: true,
  },
  'skin.html': {
    file: 'skin.html',
    title: '温商MC 皮肤站｜注册、换肤与进服步骤',
    description:
      '温州商学院 Minecraft 社团皮肤站使用说明：领取邀请码、注册账号、上传皮肤并设置角色、登录进服，共四步。附邀请码的用途，以及它与服务器准入、线下活动资格的区别。',
    crumb: '皮肤站',
    indexable: true,
  },
  'maps.html': {
    file: 'maps.html',
    title: '温州商学院 Minecraft 校园地图｜2D 与 3D',
    parent: 'campus.html',
    description:
      '温州商学院 Minecraft 复建校园的在线地图：2D 正北朝上、垂直俯瞰，适合找楼认路；3D 采用原版方块材质，可以转动和靠近查看。附 15 处建筑索引和操作方法。地图按批次更新，不显示在线玩家。',
    crumb: '校园地图',
    indexable: true,
  },
  'invite.html': {
    file: 'invite.html',
    title: '领取皮肤站邀请码｜名单核验与校外申请',
    parent: 'skin.html',
    description:
      '领取温州商学院 Minecraft 社团皮肤站邀请码：名单内的同学填写本人姓名和 11 位学号，核验后当场领取；校外与未登记人员提交申请，由管理员审核。姓名和学号仅用于核验身份和发放邀请码。',
    crumb: '领取邀请码',
    indexable: true,
  },
  'school.html': {
    file: 'school.html',
    title: '温州商学院教务与校内入口｜温商MC',
    description:
      '温州商学院校内常用入口：教务系统、统一身份认证（校园门户）、校园邮箱、WebVPN，以及各学院与行政部门官网。由学生社团整理，均为学校官方系统的外部链接，本站只提供导航。',
    crumb: '校内入口',
    indexable: true,
  },
  'faq.html': {
    file: 'faq.html',
    title: '常见问题｜服务器、皮肤站、启动器与地图｜温商MC',
    description:
      '温州商学院 Minecraft（我的世界）社团常见问题：如何加入、服务器地址和版本、没有正版能否进服、皮肤站邀请码如何领取、启动器无法打开如何处理、校园地图如何使用，以及姓名和学号如何保管。',
    crumb: '常见问题',
    indexable: true,
  },
  // 校外申请的私密链接：绝不收录，也不进 sitemap；robots.txt 另外写了 Disallow
  'invite-result.html': {
    file: 'invite-result.html',
    title: '校外申请结果 · 温商MC WZBC MC',
    description: '用提交申请时保存的私密链接，查看温州商学院 Minecraft 社团校外申请的审核进度。',
    crumb: null,
    indexable: false,
    robots: 'noindex, nofollow',
  },
  '404.html': {
    file: '404.html',
    title: '页面不存在 · WZBC MC',
    description:
      '温州商学院 Minecraft 社团官网：该地址没有对应的页面。请返回首页，或通过导航进入校园复建、服务器、皮肤站与加入社团页面。',
    crumb: null,
    indexable: false,
  },
};

// ---------- 工具 ----------
function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function canonicalOf(page) {
  return page.file === 'index.html' ? `${SITE}/` : `${SITE}/${page.file}`;
}
function replaceOnce(html, find, repl, label) {
  const n = html.split(find).length - 1;
  if (n !== 1) throw new Error(`[${label}] 期望命中 1 次，实际 ${n} 次：${find.slice(0, 80)}`);
  return html.replace(find, () => repl);
}
function replaceAll(html, find, repl) {
  return html.split(find).join(repl);
}

/** 网页里的一段 HTML 变回纯文字 */
function plain(html) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) =>
      hex || dec ? String.fromCodePoint(parseInt(hex || dec, hex ? 16 : 10)) : named[name] ?? all)
    .replace(/\s+/g, ' ')
    .trim();
}

/** 常见问题：直接取网页上看得到的字，所以和页面永远一致 */
function questions(html) {
  const found = [...html.matchAll(/<details\b[^>]*\bdata-faq-item\b[^>]*>([\s\S]*?)<\/details>/g)].map(([, item]) => {
    const q = /<h3\b[^>]*\bdata-faq-q\b[^>]*>([\s\S]*?)<\/h3>/.exec(item);
    const a = /<div\b[^>]*\bdata-faq-a\b[^>]*>([\s\S]*?)<\/div>/.exec(item);
    const text = a && [...a[1].matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g)].map(([, p]) => plain(p)).join('\n');
    if (!q || !text) throw new Error('[faq.html] 有一条问答取不到文字：' + plain(item).slice(0, 40));
    return { '@type': 'Question', name: plain(q[1]), acceptedAnswer: { '@type': 'Answer', text } };
  });
  if (!found.length) throw new Error('[faq.html] 页面上没有找到问答（data-faq-item）');
  return found;
}

/** 页面上看到的面包屑，要和写给搜索引擎的一样 */
function checkCrumbs(page, html) {
  if (!page.crumb) return;
  const nav = /<nav class="breadcrumb"[^>]*>([\s\S]*?)<\/nav>/.exec(html);
  if (!nav) throw new Error(`[${page.file}] 页面上没有面包屑（nav.breadcrumb）`);
  const seen = [...nav[1].matchAll(/<(a|span)\b([^>]*)>([\s\S]*?)<\/\1>/g)]
    .filter(([, , attrs]) => !attrs.includes('aria-hidden')).map(([, , , text]) => plain(text)).join(' > ');
  const want = trail(page).map(({ name }) => name).join(' > ');
  if (seen !== want) throw new Error(`[${page.file}] 面包屑不一致：页面是「${seen}」，这里是「${want}」`);
}
function trail(page) {
  const list = [{ name: page.crumb, item: canonicalOf(page) }];
  for (let up = page.parent && PAGES[page.parent]; up; up = up.parent && PAGES[up.parent]) list.unshift({ name: up.crumb, item: canonicalOf(up) });
  return [{ name: '首页', item: `${SITE}/` }, ...list];
}

const CAMPUS = `${SITE}/campus.html#campus`;
const viewer = (view) => `${SITE}/campus-maps/${view}/#app`;
/**
 * 复建的校园和看它用的两张地图。#campus 是社团在 Minecraft 里做的作品，不是学校的实际校区，所以不写地址和经纬度。
 * 校园页和地图页放的是一字不差的同一份，每个节点都有固定的 @id，合起来看也只有一座校园。楼只列登记了名称的那些。
 */
function campusNodes() {
  const map = (view, name, description) => ({
    '@type': 'WebApplication',
    '@id': viewer(view),
    name,
    description,
    url: `${SITE}/campus-maps/${view}/`,
    applicationCategory: 'TravelApplication',
    operatingSystem: 'Any',
    browserRequirements: view === '3d' ? '需要开启 JavaScript、支持 WebGL 2 的现代浏览器；不支持时可改用 2D 地图' : '需要开启 JavaScript 的现代浏览器',
    inLanguage: 'zh-CN',
    isAccessibleForFree: true,
    about: { '@id': CAMPUS },
    publisher: { '@id': `${SITE}/#organization` },
  });
  return [
    {
      '@type': ['CreativeWork', 'Place'],
      '@id': CAMPUS,
      name: '方块温商',
      alternateName: '温州商学院校园（Minecraft 复建）',
      description: '温州商学院 Minecraft 社团按一格方块一米的比例，在 Minecraft 里复建的温州商学院校园。',
      url: `${SITE}/campus.html`,
      inLanguage: 'zh-CN',
      creator: { '@id': `${SITE}/#organization` },
      hasMap: [`${SITE}/campus-maps/2d/`, `${SITE}/campus-maps/3d/`],
      containsPlace: namedBuildings.map(({ name }) => ({ '@type': 'Place', '@id': `${SITE}/maps.html#${name}`, name })),
    },
    map('2d', '方块温商 2D 地图', '正北朝上、从正上方俯瞰的校园地图，可以拖动、缩放、按名称找楼。'),
    map('3d', '方块温商 3D 地图', '用原版方块材质呈现的立体校园，可以转动、凑近看，有四种天色。'),
  ];
}
/** 两个平台分开发布，版本、日期、大小都跟着 lib/launcher.ts 走 */
function launcherNodes(html) {
  const systems = { windows: 'Windows 10, Windows 11 (x64)', macos: 'macOS 14.0 或更高版本（Apple 芯片）' };
  const names = { windows: 'Windows', macos: 'macOS' };
  return Object.entries(launcherBuilds).map(([id, build]) => {
    if (!html.includes(`id="${id}"`)) throw new Error(`[launcher.html] 页面上没有 ${names[id]} 版的锚点 #${id}`);
    for (const text of [build.version, build.size, build.download])
      if (!html.includes(text)) throw new Error(`[launcher.html] 页面上没有 ${names[id]} 版的 ${text}`);
    return {
      '@type': 'SoftwareApplication',
      '@id': `${SITE}/launcher.html#${id}`,
      name: `WZBC-Launcher（${names[id]} 版）`,
      description: '温州商学院 Minecraft 社团维护的免费开源 Minecraft Java 版启动器。',
      url: `${SITE}/launcher.html#${id}`,
      applicationCategory: 'GameApplication',
      operatingSystem: systems[id],
      softwareVersion: build.version.replace(/^v/, ''),
      datePublished: build.date,
      fileSize: build.size,
      downloadUrl: build.download,
      releaseNotes: build.notes,
      sameAs: launcherRepo,
      license: `${launcherRepo}/blob/main/LICENSING.md`,
      isAccessibleForFree: true,
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'CNY' },
      publisher: { '@id': `${SITE}/#organization` },
    };
  });
}

function headBlock(page, html) {
  const canonical = canonicalOf(page);
  const robots = page.indexable
    ? 'index,follow,max-image-preview:large,max-snippet:-1,max-video-preview:-1'
    : page.robots || 'noindex,follow';
  const lines = [
    `<meta name="robots" content="${robots}">`,
    `<meta name="author" content="${esc(ORG_NAME)}">`,
  ];
  if (page.indexable) lines.push(`<link rel="canonical" href="${canonical}">`);
  lines.push(
    `<link rel="apple-touch-icon" sizes="180x180" href="/assets/icon-180.png">`,
  );
  // 私密的申请结果页和错误页不供分享，不放分享卡片
  if (page.indexable) lines.push(
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="${esc(SITE_NAME)}">`,
    `<meta property="og:locale" content="zh_CN">`,
    `<meta property="og:title" content="${esc(page.title)}">`,
    `<meta property="og:description" content="${esc(page.description)}">`,
    `<meta property="og:url" content="${canonical}">`,
    `<meta property="og:image" content="${OG_IMAGE}">`,
    `<meta property="og:image:secure_url" content="${OG_IMAGE}">`,
    `<meta property="og:image:type" content="image/jpeg">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta property="og:image:alt" content="${esc(OG_ALT)}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${esc(page.title)}">`,
    `<meta name="twitter:description" content="${esc(page.description)}">`,
    `<meta name="twitter:image" content="${OG_IMAGE}">`,
    `<meta name="twitter:image:alt" content="${esc(OG_ALT)}">`,
  );
  lines.push(`<script type="application/ld+json">${jsonLd(page, html)}</script>`);
  return lines.join('');
}

function jsonLd(page, html) {
  const canonical = canonicalOf(page);
  const graph = [
    {
      '@type': 'Organization',
      '@id': `${SITE}/#organization`,
      name: ORG_NAME,
      alternateName: ORG_ALT,
      description: '温州商学院 Minecraft 社团在 Minecraft 里复建温州商学院校园，运行公益服务器，维护皮肤站和免费开源的启动器。',
      url: `${SITE}/`,
      logo: { '@type': 'ImageObject', url: LOGO, width: 1714, height: 1714 },
      email: EMAIL,
      contactPoint: { '@type': 'ContactPoint', contactType: '社团管理员', email: EMAIL, availableLanguage: 'zh-CN' },
      // sameAs 只放「同一个实体」的其他网址（我们自己的入口）。
      // 学校与联盟是「关系」而不是「同一实体」，必须用 parentOrganization / memberOf；
      // 把它们塞进 sameAs 等于声明「学校官网就是我们社团」，属于实体错误。
      sameAs: [BILIBILI, SKIN_SITE],
      parentOrganization: { '@type': 'CollegeOrUniversity', name: '温州商学院', url: SCHOOL },
      memberOf: { '@type': 'Organization', name: 'Minecraft 高校联盟（MUA）', url: MUA },
    },
    {
      '@type': 'WebSite',
      '@id': `${SITE}/#website`,
      url: `${SITE}/`,
      name: SITE_NAME,
      alternateName: ORG_ALT,
      inLanguage: 'zh-CN',
      publisher: { '@id': `${SITE}/#organization` },
    },
    {
      '@type': page.file === 'faq.html' ? ['WebPage', 'FAQPage'] : 'WebPage',
      '@id': `${canonical}#webpage`,
      url: canonical,
      name: page.title,
      description: page.description,
      inLanguage: 'zh-CN',
      isPartOf: { '@id': `${SITE}/#website` },
      about: { '@id': page.file === 'campus.html' || page.file === 'maps.html' ? CAMPUS : `${SITE}/#organization` },
      primaryImageOfPage: {
        '@type': 'ImageObject',
        url: OG_IMAGE,
        width: 1200,
        height: 630,
        caption: OG_ALT,
      },
      ...(page.crumb ? { breadcrumb: { '@id': `${canonical}#breadcrumb` } } : {}),
      ...(page.file === 'faq.html' ? { mainEntity: questions(html) } : {}),
      ...(page.file === 'campus.html' ? { mainEntity: { '@id': CAMPUS } } : {}),
      ...(page.file === 'maps.html' ? { mainEntity: ['2d', '3d'].map((view) => ({ '@id': viewer(view) })) } : {}),
      ...(page.file === 'launcher.html' ? { mainEntity: Object.keys(launcherBuilds).map((id) => ({ '@id': `${canonical}#${id}` })) } : {}),
    },
  ];
  if (page.crumb) {
    graph.push({
      '@type': 'BreadcrumbList',
      '@id': `${canonical}#breadcrumb`,
      itemListElement: trail(page).map((step, index) => ({ '@type': 'ListItem', position: index + 1, ...step })),
    });
  }
  if (page.file === 'launcher.html') graph.push(...launcherNodes(html));
  if (page.file === 'campus.html' || page.file === 'maps.html') graph.push(...campusNodes());
  const payload = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph });
  return payload.replace(/</g, '\\u003c');
}

// 首页的大标题是拆开排的英文字标，搜索引擎读出来连不成词；把读屏用的那句话原样补成看不见的文字
const hidden = (text) =>
  `<span style="position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;border:0">${text}</span>`;

// ---------- 主流程 ----------
function main() {
  const root = process.argv[2];
  if (!root) throw new Error('用法: node infra/seo/optimize.cjs <wwwroot 绝对路径>');
  if (!fs.existsSync(root)) throw new Error('目录不存在: ' + root);

  const report = [];

  for (const key of Object.keys(PAGES)) {
    const page = PAGES[key];
    const file = path.join(root, page.file);
    if (!fs.existsSync(file)) throw new Error('页面缺失: ' + file);
    let html = fs.readFileSync(file, 'utf8');
    const before = html.length;

    checkCrumbs(page, html);

    // 1) 解除 noindex
    html = replaceOnce(
      html,
      '<meta name="robots" content="noindex,nofollow">',
      '',
      `${key}/解除noindex`
    );

    // 2) 替换 title
    const oldTitle = /<title>[\s\S]*?<\/title>/.exec(html);
    if (!oldTitle) throw new Error(`[${key}] 未找到 <title>`);
    html = html.replace(oldTitle[0], () => `<title>${esc(page.title)}</title>`);

    // 3) 替换 description
    html = replaceOnce(
      html,
      /<meta name="description" content="[^"]*">/.exec(html)[0],
      `<meta name="description" content="${esc(page.description)}">`,
      `${key}/description`
    );

    // 4) 注入 SEO head 块（紧跟 </title> 之后）
    html = replaceOnce(
      html,
      `</title>`,
      `</title>${headBlock(page, html)}`,
      `${key}/注入head`
    );

    // 5) 首页 h1 补可读文本（视觉不变）
    if (page.file === 'index.html') {
      const titles = html.match(/<h1\b[^>]*>/g) || [];
      const label = titles.length === 1 && /\baria-label="([^"]+)"/.exec(titles[0]);
      if (!label || !label[1].includes(ORG_NAME)) throw new Error('[index/h1] 首页要有唯一一个 h1，aria-label 里写明社团全名');
      html = replaceOnce(html, titles[0], titles[0] + hidden(label[1]), 'index/h1');
    }

    fs.writeFileSync(file, html);
    report.push(`  ${key.padEnd(12)} +${html.length - before}B  title=${page.title.length}字  desc=${page.description.length}字  canonical=${page.indexable ? canonicalOf(page) : '(无/indexable=false)'}`);
  }

  // 6) 站内 /index.html 归一为 /
  let linkFixed = 0;
  for (const key of Object.keys(PAGES)) {
    const file = path.join(root, PAGES[key].file);
    let html = fs.readFileSync(file, 'utf8');
    const n = html.split('href="/index.html"').length - 1;
    if (n) {
      html = replaceAll(html, 'href="/index.html"', 'href="/"');
      fs.writeFileSync(file, html);
      linkFixed += n;
    }
  }

  // 7) robots.txt
  // Content-Signal（contentsignals.org / IETF draft-romm-aipref-contentsignals）：
  //   search=yes    —— 允许 AI 搜索引擎收录并引用（我们的目标就是被搜到）
  //   ai-input=yes  —— 允许在回答时把本站内容作为输入引用（= 被 AI 提到）
  //   ai-train=no   —— 不授权进入训练语料（校徽与校园图素材授权只覆盖展示，不覆盖再训练）
  const robots = [
    'User-agent: *',
    'Content-Signal: ai-train=no, search=yes, ai-input=yes',
    'Allow: /',
    'Disallow: /invite-result',
    '',
    `Sitemap: ${SITE}/sitemap.xml`,
    '',
  ].join('\n');
  fs.writeFileSync(path.join(root, 'robots.txt'), robots);

  // 8) sitemap.xml
  const today = new Date().toISOString().slice(0, 10);
  const urls = Object.values(PAGES)
    .filter((p) => p.indexable)
    .map((p) => {
      const loc = canonicalOf(p);
      const priority = p.file === 'index.html' ? '1.0' : '0.7';
      return `  <url>\n    <loc>${loc}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>${priority}</priority>\n  </url>`;
    })
    .join('\n');
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
  fs.writeFileSync(path.join(root, 'sitemap.xml'), sitemap);

  // 9) og 封面图：从校园全景 webp 生成 1200x630 jpg
  const sharp = require(path.join(__dirname, '..', '..', 'apps', 'web', 'node_modules', 'sharp'));
  const ogOut = path.join(root, 'assets', 'og-cover.jpg');

  console.log('页面改写：');
  console.log(report.join('\n'));
  console.log(`站内链接归一 /index.html -> / ：${linkFixed} 处`);
  console.log(`robots.txt  : ${robots.length}B`);
  console.log(`sitemap.xml : ${sitemap.length}B，${sitemap.match(/<loc>/g).length} 条`);

  return sharp(path.join(root, OG_SRC))
    .resize(1200, 630, { fit: 'cover', position: 'centre' })
    .jpeg({ quality: 84, mozjpeg: true })
    .toFile(ogOut)
    .then((info) => {
      console.log(`og-cover.jpg: ${info.width}x${info.height} ${(info.size / 1024).toFixed(0)}KB`);
      console.log('SEO 后处理完成。');
    });
}

if (require.main === module) main();
module.exports = { PAGES, SITE, OG_ALT, jsonLd, headBlock, checkCrumbs, questions, plain, trail };
