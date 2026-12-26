/**
 * 从源码里取出每套标题字体需要的字。
 * scripts/subset-fonts.py 用它裁字体，tests/fonts.test.ts 用它检查有没有漏字，两边规则一致。
 */
import fs from 'node:fs';
import path from 'node:path';

const src = path.join(import.meta.dirname, '../src');
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const file = path.join(dir, entry.name);
  return entry.isDirectory() ? walk(file) : [file];
});
const read = (file) => fs.readFileSync(path.join(src, file), 'utf8');
const all = (text, pattern, group = 1) => [...text.matchAll(pattern)].map((match) => match[group]).join('');
/** 去掉标签；花括号里只留字符串 */
const plain = (html) => html.replace(/<[^>]*>/g, '').replace(/\{[^{}]*\}/g, (code) => all(code, /(['"`])(.*?)\1/g, 2));
/** 只留需要字形的字符：可见的 ASCII、中文和中文标点 */
const letters = (text) => [...new Set(text)].filter((char) => char > ' ' && char !== '\u200b' && !/[\u{1F000}-\u{1FAFF}\uFE0F]/u.test(char)).sort().join('');
/** 注释不会显示在页面上，里面的字不用管 */
const uncommented = (text) => text.replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, '').replace(/(^|[\s;,{}()])\/\/[^\n]*/g, '$1');
const ASCII = Array.from({ length: 94 }, (_, i) => String.fromCharCode(33 + i)).join('');
const PUNCTUATION = '，。、！？：；（）「」《》—…·“”‘’−';

export function fontText() {
  const files = walk(src).filter((file) => /\.(astro|ts)$/.test(file) && !file.includes(`${path.sep}vendor${path.sep}`));
  // 楼名也会出现在标题里（照片说明、地点卡片），所以 lib/buildings.ts 里的名称全部算进标题字体；改了楼名要重新裁一次字体
  const sources = files.map((file) => uncommented(fs.readFileSync(file, 'utf8')));
  const headings = sources.map((text) => plain(all(text, /<(h[1-3])\b[^>]*>([\s\S]*?)<\/\1>/g, 2)) + all(text, /\b(?:name|title)\s*[:=]\s*(['"])(.*?)\1/g, 2)).join('')
    + all(read('lib/buildings.ts'), /^ {2}[a-z]+: '([^']+)'/gm)
    + ['MapChoices', 'SkinChoices'].map((name) => plain(all(read(`components/${name}.astro`), /<strong>([\s\S]*?)<\/strong>/g))).join('');
  const album = read('components/CampusAlbum.astro'), members = read('components/MemberShots.astro');
  const water = plain(all(album, /<section class="chapter chapter-water"[\s\S]*?<div class="chapter-text[^>]*>([\s\S]*?)<\/div>/g));
  const chapters = all(album, /const chapters = \[([\s\S]*?)\] as const/g);
  return {
    heading: ' ' + letters(headings + ASCII + PUNCTUATION),
    light: letters(plain(all(read('pages/index.astro'), /<span class="title-(?:night|rain)"[^>]*>([\s\S]*?)<\/span>\n/g))),
    serif: letters([album, members].map((text) => plain(all(text, /<(h[23])\b[^>]*>([\s\S]*?)<\/\1>/g, 2))).join('') + water + chapters.replace(/[^\u4e00-\u9fff]/g, '') + '校园画册0123456789格' + PUNCTUATION),
    site: ' ' + letters(sources.join('') + ASCII + PUNCTUATION)
  };
}
if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) process.stdout.write(JSON.stringify(fontText()));
