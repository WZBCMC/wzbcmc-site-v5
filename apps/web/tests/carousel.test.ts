import { beforeEach, describe, expect, it, vi } from 'vitest';
import { initCarousels } from '../src/scripts/carousel';
import { __setReducedMotion } from './setup';

// happy-dom 不解码图片：统一让图片“解码成功”。
Object.defineProperty(HTMLImageElement.prototype, 'naturalWidth', {
  configurable: true,
  get(): number { return 16; }
});

const heroMarkup = (count: number): string => `
<section data-carousel data-interval="7000" aria-label="轮播">
  <div class="stage-window"><div class="stage-media" id="media-1">
    ${Array.from({ length: count }, (_, i) => `
      <figure data-slide data-caption="图${i + 1}" ${i === 0 ? '' : 'hidden'}>
        <img src="/assets/cover-${i + 1}.webp" alt="" width="1800" height="963">
      </figure>`).join('')}
  </div></div>
  <div class="stage-rail">
    <p class="slide-caption"><span data-slide-count>01 / 0${count}</span><strong data-slide-caption>图1</strong></p>
    <div class="carousel-dots" data-carousel-dots hidden></div>
  </div>
  <p class="carousel-message" data-carousel-status></p>
  <p class="carousel-a11y" id="help-1" data-carousel-help hidden>帮助</p>
</section>`;

const fireLoad = (root: ParentNode): void => {
  root.querySelectorAll('img').forEach((img) => img.dispatchEvent(new Event('load')));
};

describe('轮播初始化（014 等效行为）', () => {
  beforeEach(() => {
    __setReducedMotion(false);
    document.body.innerHTML = heroMarkup(5);
  });

  it('为每张幻灯片生成圆点并显示首图状态', () => {
    initCarousels();
    const dots = document.querySelectorAll('.carousel-dot');
    expect(dots.length).toBe(5);
    expect(dots[0].getAttribute('aria-current')).toBe('true');
    expect(document.querySelector('[data-slide-count]')?.textContent).toBe('01 / 05');
    expect(document.querySelector('[data-slide-caption]')?.textContent).toBe('图1');
    expect((document.querySelector('[data-carousel-dots]') as HTMLElement | null)?.hidden).toBe(false);
    expect((document.querySelector('[data-carousel-help]') as HTMLElement | null)?.hidden).toBe(false);
    expect(document.querySelector('[data-slide][aria-hidden="true"]')?.getAttribute('data-caption')).toBe('图2');
  });

  it('点选后更新计数、说明文字与当前点（图片就绪后）', async () => {
    const [controller] = initCarousels();
    const pending = controller.select(2);
    fireLoad(document);
    await pending;
    expect(controller.current()).toBe(2);
    expect(document.querySelector('[data-slide-count]')?.textContent).toBe('03 / 05');
    expect(document.querySelector('[data-slide-caption]')?.textContent).toBe('图3');
    expect(document.querySelectorAll('.carousel-dot')[2].getAttribute('aria-current')).toBe('true');
  });

  it('减少动态效果时不自动播放，手动选择仍即时更新', async () => {
    __setReducedMotion(true);
    const [controller] = initCarousels();
    expect(controller.root.dataset.playback).toBe('reduced');
    const pending = controller.select(1);
    fireLoad(document);
    await pending;
    expect(controller.current()).toBe(1);
  });

  it('三张幻灯片生成三个圆点（下部轮播）', () => {
    document.body.innerHTML = heroMarkup(3);
    initCarousels();
    expect(document.querySelectorAll('.carousel-dot').length).toBe(3);
  });
});

describe('校园精华：页面自带小图按钮、淡化切换、暂停键', () => {
  const walk = `
<section data-carousel data-transition="fade" aria-label="校园实景">
  <div class="stage-media" id="walk">${[1, 2, 3].map((n) => `<figure data-slide data-caption="图${n}" ${n === 1 ? '' : 'hidden'}><img src="/assets/walk-${n}.webp" alt=""></figure>`).join('')}</div>
  <div data-carousel-dots hidden>${[0, 1, 2].map((n) => `<button type="button" data-carousel-dot="${n}">小图${n + 1}</button>`).join('')}<button type="button" data-carousel-toggle aria-label="暂停轮播"></button></div>
  <p data-carousel-status></p>
</section>`;
  const toggle = (): HTMLButtonElement => document.querySelector('[data-carousel-toggle]') as HTMLButtonElement;
  beforeEach(() => { __setReducedMotion(false); document.body.innerHTML = walk; });

  it('沿用已有按钮，不再生成圆点，并把按钮和图片对应起来', () => {
    initCarousels();
    const buttons = document.querySelectorAll('[data-carousel-dot]');
    expect(buttons.length).toBe(3);
    expect(document.querySelectorAll('.carousel-dot').length).toBe(0);
    expect(buttons[1].getAttribute('aria-controls')).toBe('walk-slide-2');
    expect(buttons[0].getAttribute('aria-current')).toBe('true');
  });

  it('换图时发出事件，圆窗地图跟着走', async () => {
    const [controller] = initCarousels();
    const seen: number[] = [];
    controller.root.addEventListener('carousel:change', (event) => { seen.push((event as CustomEvent<{ index: number }>).detail.index); });
    const pending = controller.select(2);
    fireLoad(document);
    await pending;
    expect(seen).toEqual([2]);
    expect(document.querySelectorAll('[data-carousel-dot]')[2].getAttribute('aria-current')).toBe('true');
  });

  it('暂停键切换状态和名称；减少动态效果时不显示', () => {
    const [controller] = initCarousels();
    toggle().click();
    expect(controller.root.dataset.userPaused).toBe('true');
    expect(toggle().getAttribute('aria-label')).toBe('继续轮播');
    toggle().click();
    expect(controller.root.dataset.userPaused).toBe('false');
    expect(toggle().getAttribute('aria-label')).toBe('暂停轮播');
    __setReducedMotion(true);
    document.body.innerHTML = walk;
    initCarousels();
    expect(toggle().hidden).toBe(true);
  });
});
