import { describe, expect, it, vi } from 'vitest';

describe('动效降级（014 等效行为）', () => {
  it('无 IntersectionObserver 时 .reveal 元素直接可见', async () => {
    vi.resetModules();
    const saved = window.IntersectionObserver;
    Reflect.deleteProperty(window, 'IntersectionObserver');
    document.body.innerHTML = '<section class="reveal"><h2>标题</h2></section>';
    try {
      await import('../src/scripts/motion');
      expect(document.querySelector('.reveal')?.classList.contains('is-visible')).toBe(true);
    } finally {
      if (saved) window.IntersectionObserver = saved;
    }
  });

  it('减少动态效果时不注入动画状态类', async () => {
    vi.resetModules();
    const { __setReducedMotion } = await import('./setup');
    __setReducedMotion(true);
    document.body.innerHTML = '<div class="line-scene"><span></span></div>';
    await import('../src/scripts/motion');
    expect(document.querySelector('.line-scene')?.classList.contains('motion-running')).toBe(false);
  });
});
