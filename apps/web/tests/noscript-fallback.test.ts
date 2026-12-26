import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/* 018 回归防护：Layout 的无脚本回退样式随 <noscript> 输出在打包样式表之前，
 * 若选择器与主样式表同特异性，后者会按文档顺序胜出，导致无 JS 时移动端导航
 * 整段不可见（014 基线中 noscript 在样式表之后，因此没有这个问题）。
 * 这里锁定「每条回退选择器都带 body 前缀」的约定，避免该静默回归再次发生。 */

// vitest 的 root 为 apps/web；happy-dom 下 import.meta.url 不是 file: 协议，故用 cwd 解析
const layout = readFileSync(resolve(process.cwd(), 'src/layouts/Layout.astro'), 'utf8');

const start = layout.indexOf('const noscriptStyle');
const end = layout.indexOf('\n', layout.indexOf("';", start));
const block = layout.slice(start, end);
const cssStrings = [...block.matchAll(/'([^'\n]*\{[^'\n]*)'/g)].map((m) => m[1]!);
/** 去掉媒体查询的外壳，只留里面的规则 */
const flat = (css: string): string => css.replace(/@media[^{]*\{((?:[^{}]*\{[^{}]*\})*)\}/g, '$1');

describe('无脚本回退样式', () => {
  it('全站共用一条回退样式', () => {
    expect(cssStrings).toHaveLength(1);
  });

  it('每条选择器都带 body 前缀，使特异性高于主样式表的单类选择器', () => {
    const selectors = cssStrings.flatMap((css) =>
      flat(css)
        .split('}')
        .filter((rule) => rule.trim().length > 0)
        .flatMap((rule) => rule.split('{')[0]!.split(',')),
    );
    expect(selectors.length).toBeGreaterThan(0);
    for (const selector of selectors) {
      expect(selector.trim()).toMatch(/^body(?::has\([^)]*\))? /);
    }
  });

  it('没有脚本就用不了的复制按钮会收起', () => {
    for (const css of cssStrings) expect(css).toContain('body .needs-js,body .copy-button{display:none!important}');
  });

  it('保留移动端无脚本所需的显示/隐藏规则', () => {
    for (const css of cssStrings) {
      expect(css).toContain('body .menu-button{display:none}');
      expect(css).toContain('body .navigation{display:flex');
      expect(css).toContain('body .site-header{height:auto');
    }
  });

  it('手机上没有脚本时，下拉里的入口直接排开，收起的次线路也显示出来', () => {
    for (const css of cssStrings) {
      expect(css).toContain('@media(max-width:860px){body .nav-group{display:contents}');
      expect(css).toContain('body .is-extra{display:flex!important}');
    }
  });
});
