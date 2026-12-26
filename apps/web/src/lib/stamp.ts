/**
 * 素材网址里的内容指纹：/assets/sky/day.webp → /assets/sky/day.webp?v=1a2b3c4d。
 *
 * 静态文件会在访客的浏览器和 CDN 里缓存一天左右。指纹跟着内容变，所以换掉图片、字体或白膜以后，
 * 访客马上看到新的，不会新旧混着用。文件名不用改，服务器也不用设置，问号后面的部分它不看。
 *
 * 只在构建时能用（要读硬盘），浏览器里的脚本不要引用；脚本要用的值写在标签的 data-* 里带过去。
 * 字体的指纹由 scripts/subset-fonts.py 写进 fonts.css，算法相同，tests/fonts.test.ts 会核对。
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stills } from './campus';

const fingerprint = (paths: readonly string[]): string => {
  const hash = createHash('sha1');
  for (const path of paths) hash.update(readFileSync(join(process.cwd(), 'public', path)));
  return hash.digest('hex').slice(0, 8);
};
const known = new Map<string, string>();

/** 给一个站内素材的网址加上指纹；文件不存在时构建会直接报错 */
export const stamped = (path: string): string => {
  if (!known.has(path)) known.set(path, `${path}?v=${fingerprint([path])}`);
  return known.get(path)!;
};

/** 白膜的几份数据必须是同一次生成的，混用会花屏，所以合用一个指纹 */
export const modelStamp = (): string => fingerprint(['campus.bin', 'sun.webp', 'sky.webp', 'colour.webp', 'lamp.webp', 'shadow.webp'].map((name) => `/assets/model/${name}`));

/** 沙盘的静态封面，四种天色各一张 */
export const stillCovers = (): Readonly<Record<string, string>> => ({ day: stamped(stills['3d'].file), ...Object.fromEntries(Object.entries(stills['3d'].skies).map(([sky, file]) => [sky, stamped(file)])) });
