import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { photos } from '../src/lib/photos';
import { modelStamp, stamped } from '../src/lib/stamp';

const read = (path: string): string => readFileSync(resolve(process.cwd(), 'src', path), 'utf8');

describe('素材网址里的内容指纹', () => {
  it('路径不变，后面加八位指纹；内容不同指纹就不同，文件不存在直接报错', () => {
    expect(stamped('/assets/sky/day.webp')).toMatch(/^\/assets\/sky\/day\.webp\?v=[0-9a-f]{8}$/);
    expect(stamped('/assets/sky/day.webp')).toBe(stamped('/assets/sky/day.webp'));
    expect(stamped('/assets/sky/day.webp').split('?')[1]).not.toBe(stamped('/assets/sky/dusk.webp').split('?')[1]);
    expect(() => stamped('/assets/sky/nowhere.webp')).toThrow();
  });
  it('照片登记表的三档网址都带指纹', () => {
    for (const { src, small, thumb } of Object.values(photos)) for (const url of [src, small, thumb]) expect(url).toMatch(/\.webp\?v=[0-9a-f]{8}$/);
  });
  it('白膜的几份数据合用一个指纹，由放画布的标签带给引擎', () => {
    expect(modelStamp()).toMatch(/^[0-9a-f]{8}$/);
    for (const file of ['HomeOpening', 'CampusSandbox']) expect(read(`components/${file}.astro`)).toContain('data-version={modelStamp()}');
    expect(read('scripts/model.ts')).toContain('`${FILES}${name}?v=${version}`');
    for (const name of ['model', 'remote']) expect(read(`scripts/${name}.ts`), name).toContain("host.dataset.version ?? ''"); // 网页里画、后台线程里画，用的是同一个
  });
  it('浏览器里的脚本不引用它，也不引用照片登记表：两者都要读硬盘', () => {
    for (const name of (readdirSync(resolve(process.cwd(), 'src/scripts'), { recursive: true }) as string[]).filter((file) => file.endsWith('.ts'))) expect(read(`scripts/${name}`), name).not.toMatch(/import (?!type)[^;]*lib\/(stamp|photos)'/);
    // 脚本会用到的几份登记表也不能间接带进去
    for (const name of ['sky', 'campus', 'buildings', 'camera', 'looks', 'services', 'demo', 'map/link', 'map/places', 'map/data']) expect(read(`lib/${name}.ts`), name).not.toMatch(/import (?!type)[^;]*\.{1,2}\/(stamp|photos)'/);
  });
});
