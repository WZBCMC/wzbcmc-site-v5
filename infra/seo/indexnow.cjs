#!/usr/bin/env node
/**
 * 把站点 URL 立刻推送给 IndexNow（Bing / Yandex / Seznam / Naver 共用的端点）。
 *
 * 为什么需要它：Bing 在 2022 年废弃了匿名的 sitemap ping，Google 在 2023 年也废弃了。
 * 现在"改动后立刻让引擎来抓"的正式做法就是 IndexNow —— 它不需要注册账号、
 * 不需要站长平台登录，只要在域名下放一个 <key>.txt 证明归属即可。
 *
 * 归属证明文件：apps/web/public/<key>.txt，内容就是 key 本身（32 位 hex）。
 * 该文件会随 Astro 构建进入站点根目录，部署后可直接访问
 *   https://www.wzbcmc.cn/<key>.txt
 *
 * 用法：
 *   node infra/seo/indexnow.cjs            # 提交
 *   node infra/seo/indexnow.cjs --dry-run  # 只打印请求体
 *
 * 注意：IndexNow 只对 Bing/Yandex/Seznam/Naver 生效，对 Google 和百度无效。
 */
const fs = require('node:fs');
const path = require('node:path');

const repo = path.resolve(__dirname, '..', '..');
const SITE = 'https://www.wzbcmc.cn';
const HOST = 'www.wzbcmc.cn';
const ENDPOINT = 'https://api.indexnow.org/indexnow';
const PUBLIC_DIR = path.join(repo, 'apps', 'web', 'public');

/** 在 public/ 里找归属证明文件：文件名是 32 位 hex，且内容等于文件名（不含扩展名）。 */
function findKey() {
  for (const name of fs.readdirSync(PUBLIC_DIR)) {
    const m = /^([0-9a-fA-F]{32})\.txt$/.exec(name);
    if (!m) continue;
    const body = fs.readFileSync(path.join(PUBLIC_DIR, name), 'utf8').trim();
    if (body.toLowerCase() === m[1].toLowerCase()) return m[1].toLowerCase();
  }
  throw new Error('未在 apps/web/public/ 找到 IndexNow 归属文件（应为 <32位hex>.txt，内容同文件名）');
}

/** 从 sitemap.xml 提取 URL；取不到就退回固定页面列表。 */
function siteUrls() {
  const sitemap = path.join(repo, 'apps', 'web', 'dist', 'sitemap.xml');
  if (fs.existsSync(sitemap)) {
    const urls = [...fs.readFileSync(sitemap, 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].trim());
    if (urls.length) return urls;
  }
  const pages = ['/', '/campus.html', '/servers.html', '/launcher.html', '/join.html', '/skin.html', '/maps.html', '/invite.html', '/school.html', '/faq.html'];
  return pages.map(p => SITE + p);
}

async function main() {
  const key = findKey();
  const urlList = siteUrls();
  const payload = {
    host: HOST,
    key,
    keyLocation: `${SITE}/${key}.txt`,
    urlList,
  };
  const body = JSON.stringify(payload);

  console.log(`IndexNow key : ${key}`);
  console.log(`归属文件     : ${payload.keyLocation}`);
  console.log(`提交 URL 数  : ${urlList.length}`);
  for (const u of urlList) console.log(`  ${u}`);

  if (process.argv.includes('--dry-run')) {
    console.log(`\n[dry-run] 未发送。请求体：\n${body}`);
    return;
  }

  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body,
  });
  console.log(`\n响应: HTTP ${res.status} ${res.statusText}`);
  // 200/202 = 已受理；其余见 https://www.indexnow.org/documentation 的错误码说明
  if (res.status !== 200 && res.status !== 202) {
    console.error('提交未被受理，请按 IndexNow 文档核对错误码含义再重试。');
    process.exitCode = 1;
  }
}

main().catch(err => {
  console.error(err.message);
  process.exitCode = 1;
});
