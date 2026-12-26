import { beforeEach, describe, expect, it, vi } from 'vitest';
import { initLightbox, zoomFrom } from '../src/scripts/album';
import { __setReducedMotion } from './setup';

const rect = (left: number, top: number, width: number, height: number): DOMRect => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) });
const shots = [['channel', '水景林荫道', ''], ['plaza', '博闻楼与广场', '穿过绿篱往里走'], ['room', '室内书桌走廊', '推门进来']] as const;
const dialog = (): HTMLDialogElement => document.querySelector('dialog')!;
const count = (): string | null => document.querySelector('[data-light-count]')!.textContent;
const caption = (): string | null => document.querySelector('[data-light-caption]')!.textContent;
const image = (): HTMLImageElement => document.querySelector('[data-light-image]')!;
const press = (selector: string): void => { document.querySelector<HTMLElement>(selector)!.click(); };
const link = (index: number): HTMLAnchorElement => document.querySelectorAll<HTMLAnchorElement>('[data-zoom]')[index]!;

describe('灯箱放大的起点', () => {
  it('小图和大图同比例时只缩放，不裁边', () => {
    expect(zoomFrom(rect(0, 0, 300, 200), rect(0, 0, 900, 600))).toEqual({ transform: 'translate(-300.0px, -200.0px) scale(0.3333)', clipPath: 'inset(0.0px 0.0px)' });
  });
  it('小图被裁成竖条时，大图按同一位置裁掉左右', () => {
    const frame = zoomFrom(rect(100, 100, 200, 300), rect(0, 0, 900, 600));
    expect(frame.transform).toBe('translate(-250.0px, -50.0px) scale(0.5000)');
    expect(frame.clipPath).toBe('inset(0.0px 250.0px)');
  });
});

describe('画册灯箱', () => {
  beforeEach(() => {
    __setReducedMotion(true); // 只测行为，动画由浏览器实测覆盖
    HTMLElement.prototype.scrollIntoView = vi.fn();
    document.body.innerHTML = `${shots.map(([id, name, note]) => `<a href="/assets/photos/${id}.webp" data-zoom data-name="${name}" ${note && `data-note="${note}"`}><img src="/assets/photos/${id}-480.webp" width="1920" height="1121" alt="${name}的照片"></a>`).join('')}
<dialog data-lightbox><div data-light-view><img alt="" data-light-image></div><p><b data-light-count></b><span data-light-caption></span></p><button data-light-prev>上一张</button><button data-light-next>下一张</button><button data-light-close>关闭</button></dialog>`;
    initLightbox();
  });

  it('点照片打开，先显示小图，说明与序号对应', () => {
    link(1).click();
    expect(dialog().open).toBe(true);
    expect(count()).toBe('02/03');
    expect(caption()).toBe('博闻楼与广场，穿过绿篱往里走');
    expect(image().alt).toBe('博闻楼与广场的照片');
    expect(image().getAttribute('width')).toBe('1920'); // 比例先占好，换原图时不跳动
  });
  it('上一张、下一张和方向键首尾相接', () => {
    link(2).click();
    press('[data-light-next]');
    expect(count()).toBe('01/03');
    expect(caption()).toBe('水景林荫道'); // 没写说明的照片只显示名称，不留多余的逗号
    press('[data-light-prev]');
    expect(count()).toBe('03/03');
    dialog().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(count()).toBe('02/03');
  });
  it('关闭后焦点回到当前这张照片', () => {
    link(0).click();
    press('[data-light-next]');
    press('[data-light-close]');
    expect(dialog().open).toBe(false);
    expect(document.activeElement).toBe(link(1));
  });
  it('Esc 走同一条关闭流程', () => {
    link(0).click();
    const cancel = new Event('cancel', { cancelable: true });
    dialog().dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(true);
    expect(dialog().open).toBe(false);
  });
  it('点照片放大到原尺寸，再点一次还原；点空白关闭', () => {
    link(0).click();
    const view = document.querySelector<HTMLElement>('[data-light-view]')!;
    image().click();
    expect(view.classList.contains('is-full')).toBe(true);
    image().click();
    expect(view.classList.contains('is-full')).toBe(false);
    view.click();
    expect(dialog().open).toBe(false);
  });
  it('按住 Ctrl 点照片时交给浏览器，在新标签页打开原图', () => {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true });
    link(0).dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(dialog().open).toBe(false);
  });
});
