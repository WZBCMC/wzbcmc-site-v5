/**
 * 让网页里的脚本留在原来的位置、按原来的先后执行。
 *
 * 站点前面的 Cloudflare 开着 Rocket Loader，它会把脚本挪到页面画出来以后再跑。
 * 首页的天色要在第一帧之前写好，被它一挪，晴夜和雨天打开时就会先闪一下白天。
 * 官方的豁免写法是在标签上加 data-cfasync="false"（要写在 src 前面）。打包出来的脚本标签由 Astro 生成，
 * 源码里加不上，所以等网页都生成好以后统一补一遍。没有 Cloudflare 时这个属性不起任何作用。
 */
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const pinned = (html) => html.replace(/<script(?=[\s>])(?![^>]*\sdata-cfasync=)(?![^>]*\btype="application\/ld\+json")/g, '<script data-cfasync="false"');

export const keepScripts = () => ({
  name: 'keep-scripts',
  hooks: {
    'astro:build:done': async ({ dir }) => {
      const root = fileURLToPath(dir);
      const pages = (await readdir(root, { recursive: true })).filter((name) => name.endsWith('.html'));
      await Promise.all(pages.map(async (name) => { const file = join(root, name), html = await readFile(file, 'utf8'); await writeFile(file, pinned(html)); }));
    }
  }
});
