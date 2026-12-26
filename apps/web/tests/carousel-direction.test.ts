import { beforeEach, describe, expect, it } from 'vitest';
import { SLIDE_INTERVAL_MS, SLIDE_MS, initCarousels, slideDirection } from '../src/scripts/carousel';
import { __setReducedMotion } from './setup';

/* 019 用户反馈：切换方向反了、自动切换偏慢。这里钉住方向语义与节奏常量。 */

describe('轮播交接方向（019 修正）', () => {
  it('顺序前进返回 +1：末张绕回首张也算前进', () => {
    expect(slideDirection(0, 1, 5)).toBe(1);
    expect(slideDirection(3, 4, 5)).toBe(1);
    expect(slideDirection(4, 0, 5)).toBe(1);
  });

  it('后退返回 -1：含首张绕到末张与圆点向左跳', () => {
    expect(slideDirection(1, 0, 5)).toBe(-1);
    expect(slideDirection(3, 2, 5)).toBe(-1);
    expect(slideDirection(0, 4, 5)).toBe(-1);
  });

  it('跨多点时取较短路径', () => {
    expect(slideDirection(0, 2, 5)).toBe(1);
    expect(slideDirection(0, 3, 5)).toBe(-1);
  });

  it('原地不动按前进处理（避免反向闪烁）', () => {
    expect(slideDirection(2, 2, 5)).toBe(1);
  });
});

describe('自动切换节奏（019 提速）', () => {
  beforeEach(() => {
    __setReducedMotion(false);
    document.body.innerHTML = `
<section data-carousel aria-label="轮播">
  <div class="stage-media" id="media-1">
    <figure data-slide data-caption="图1"><img src="/assets/a.webp" alt="" width="18" height="9"></figure>
    <figure data-slide data-caption="图2" hidden><img src="/assets/b.webp" alt="" width="18" height="9"></figure>
  </div>
  <p class="carousel-message" data-carousel-status></p>
  <p class="carousel-a11y" id="help-1" data-carousel-help hidden>帮助</p>
</section>`;
  });

  it('未标注 interval 时用 4500ms，并写入 CSS 变量', () => {
    const [controller] = initCarousels();
    expect(SLIDE_INTERVAL_MS).toBe(4500);
    expect(controller.root.style.getPropertyValue('--slide-duration')).toBe('4500ms');
  });

  it('页面标注的 interval 优先', () => {
    document.querySelector('[data-carousel]')?.setAttribute('data-interval', '6000');
    const [controller] = initCarousels();
    expect(controller.root.style.getPropertyValue('--slide-duration')).toBe('6000ms');
  });

  it('交接时长比 014 的 680ms 更短', () => {
    expect(SLIDE_MS).toBeLessThan(680);
  });
});
