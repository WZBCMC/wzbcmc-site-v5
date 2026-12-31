import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fontText } from '../scripts/font-text.mjs';
import { stamped } from '../src/lib/stamp';

const css = readFileSync(resolve(process.cwd(), 'src/styles/fonts.css'), 'utf8');
const faces = [...css.matchAll(/@font-face \{([\s\S]*?)\}/g)].map(([, body]) => {
  const ranges = (/unicode-range:([^;]+);/.exec(body!)?.[1] ?? 'U+0-10FFFF').split(',').map((part) => {
    const [from, to] = part.trim().slice(2).split('-').map((hex) => parseInt(hex, 16));
    return [from!, to ?? from!] as const;
  });
  return { family: /font-family: "([^"]+)"/.exec(body!)![1]!, url: /url\("([^"]+)"\)/.exec(body!)![1]!, has: (code: number) => ranges.some(([from, to]) => code >= from && code <= to) };
});
const missing = (family: string, text: string, file = ''): string => {
  const own = faces.filter((face) => face.family === family && face.url.includes(file));
  return [...text].filter((char) => char !== ' ' && !own.some((face) => face.has(char.codePointAt(0)!))).join('');
};
const hint = '标题里有新字，请在 apps/web 运行 python scripts/subset-fonts.py 重新裁切字体；缺：';

describe('本地标题字体', () => {
  const text = fontText();
  it('标题用到的字都在首选文件里，站内其他字在备用文件里', () => {
    expect(hint + missing('WZBC Heading', text.heading, '/heading.woff2')).toBe(hint);
    expect(hint + missing('WZBC Heading', text.site)).toBe(hint);
  });
  it('雨夜标题与画册宋体没有漏字', () => {
    expect(text.light).toContain('明');
    expect(hint + missing('WZBC Light', text.light)).toBe(hint);
    expect(text.serif).toContain('册');
    expect(hint + missing('WZBC Serif', text.serif)).toBe(hint);
  });
  it('全部是站内文件，单个不超过 120 KB，许可证随字体一起发布', () => {
    for (const face of faces) {
      expect(face.url.startsWith('/assets/fonts/')).toBe(true);
      const [path] = face.url.split('?') as [string], file = resolve(process.cwd(), 'public', path.slice(1));
      expect(existsSync(file), face.url).toBe(true);
      if (!path.endsWith('.woff2')) continue;
      expect(statSync(file).size).toBeLessThan(120 * 1024);
      // 指纹要和文件内容一致，访客才不会一直用缓存里的旧字体
      expect(face.url, '字体换过以后要重新运行 python scripts/subset-fonts.py').toBe(stamped(path));
    }
    expect(existsSync(resolve(process.cwd(), 'public/assets/fonts/noto/OFL-Noto.txt'))).toBe(true);
  });
});
