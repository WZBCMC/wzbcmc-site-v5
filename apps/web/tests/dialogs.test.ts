import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initDialogs } from '../src/scripts/dialogs';
let dialog: HTMLDialogElement;
let trigger: HTMLAnchorElement;
beforeEach(() => {
  document.body.innerHTML = '<button class="menu-button">菜单</button><a id="opener" href="/skin.html" data-dialog-open="skin-dialog">Skin</a><a id="other" href="/skin.html" data-dialog-open="skin-dialog">Other</a><dialog id="skin-dialog" class="service-dialog"><button data-dialog-close>关闭</button><a href="/invite.html">邀请码</a></dialog>';
  dialog = document.querySelector('dialog')!;
  trigger = document.querySelector('#opener')!;
  initDialogs();
});
afterEach(() => vi.restoreAllMocks());
describe('022 service dialogs', () => {
  it('opens a native modal and prevents link navigation', () => {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    trigger.dispatchEvent(event); expect(dialog.open).toBe(true); expect(event.defaultPrevented).toBe(true);
  });
  it('both header and content triggers use the same dialog', () => {
    document.querySelector<HTMLAnchorElement>('#other')!.click(); expect(dialog.open).toBe(true);
  });
  it('close button closes it', () => {
    trigger.click(); dialog.querySelector<HTMLButtonElement>('button')!.click(); expect(dialog.open).toBe(false);
  });
  it('missing native dialog keeps the ordinary link fallback', () => {
    Object.defineProperty(dialog, 'showModal', { value: undefined });
    const event = new MouseEvent('click', { cancelable: true }); trigger.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false); expect(trigger.getAttribute('href')).toBe('/skin.html');
  });
  it('a failed native dialog also leaves navigation available', () => {
    vi.spyOn(dialog, 'showModal').mockImplementation(() => { throw new Error('unavailable'); });
    const event = new MouseEvent('click', { cancelable: true }); trigger.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });
  it('modified clicks retain normal link behavior', () => {
    const event = new MouseEvent('click', { cancelable: true, ctrlKey: true }); trigger.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false); expect(dialog.open).toBe(false);
  });
  it('backdrop click closes the dialog', () => {
    trigger.click(); dialog.dispatchEvent(new MouseEvent('click', { clientX: -10, clientY: -10 })); expect(dialog.open).toBe(false);
  });
  it('去本页另一处的链接会收起窗口；去别的页面照常跳转，窗口留着', () => {
    trigger.click();
    const link = dialog.appendChild(document.createElement('a'));
    link.addEventListener('click', (event) => event.preventDefault());
    link.href = '/elsewhere.html#spot-sign'; link.click(); expect(dialog.open).toBe(true);
    link.href = `${location.pathname}#spot-sign`; link.click(); expect(dialog.open).toBe(false);
  });
  it('does not trap focus on a hidden mobile navigation item after closing', () => {
    trigger.click();
    vi.spyOn(trigger, 'getClientRects').mockReturnValue([] as unknown as DOMRectList);
    dialog.close(); dialog.dispatchEvent(new Event('close'));
    expect(document.activeElement).toBe(document.querySelector('.menu-button'));
  });
});
