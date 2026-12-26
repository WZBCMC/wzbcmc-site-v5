import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { memberShots, publishedShots } from '../src/lib/members';
import { publicFile, webpSize } from './webp';

const files = (shot: (typeof memberShots)[number]): string[] => [shot.src, shot.small, ...(shot.close ? [shot.close.src] : [])];

describe('社员截图的授权开关', () => {
  it('没有确认授权的作品：页面不渲染，图片文件也不在仓库里', () => {
    for (const shot of memberShots.filter((item) => !item.consentConfirmed)) for (const file of files(shot)) expect(existsSync(publicFile(file)), `${shot.id} 尚未确认授权，请把 ${file} 移出 public`).toBe(false);
    expect(publishedShots.every((shot) => shot.consentConfirmed)).toBe(true);
  });
  it('已经确认授权的作品必须有图片和说明，尺寸和登记的一致', () => {
    expect(publishedShots.length).toBeGreaterThan(0);
    for (const shot of publishedShots) {
      expect(webpSize(shot.src)).toEqual([shot.width, shot.height]);
      expect(webpSize(shot.small)[0]).toBe(960);
      if (shot.close) expect(webpSize(shot.close.src)).toEqual([shot.close.width, shot.close.height]);
      for (const text of [shot.alt, shot.note, shot.title]) expect(text.length).toBeGreaterThan(3);
      for (const file of files(shot)) expect(statSync(publicFile(file)).size).toBeLessThan(500 * 1024);
    }
  });
  it('18 号 8 人合影已经发布', () => {
    const group = publishedShots.find((shot) => shot.id === 'group-2025-05-19');
    expect(group?.alt).toContain('八位社员');
    for (const text of [group?.alt, group?.note]) { expect(text).toContain('博闻楼前的台阶上'); expect(text).not.toContain('红砖楼'); }
  });
  it('没有空画框：只渲染已发布的作品，一张都没有时整段不出现', () => {
    const component = readFileSync(resolve(process.cwd(), 'src/components/MemberShots.astro'), 'utf8');
    expect(component).toContain('{publishedShots.length > 0 && <section');
    expect(component).toContain('publishedShots.map(');
    expect(component).not.toMatch(/memberShots|waiting|placeholder|待授权|敬请期待/);
  });
  it('目录里没有漏登记的图片', () => {
    const known = memberShots.flatMap(files).map((file) => file.split('/').pop());
    expect(readdirSync(publicFile('/assets/members')).filter((name) => !known.includes(name))).toEqual([]);
  });
});
