import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initScrollReveals, revealTargets } from '../src/scripts/scroll-reveal';
import { __setReducedMotion } from './setup';

type ObserverStub = {
  callback: IntersectionObserverCallback;
  options?: IntersectionObserverInit;
  observe: ReturnType<typeof vi.fn>;
  unobserve: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
};
let observers: ObserverStub[];
let cleanup: (() => void) | undefined;
let cancel: ReturnType<typeof vi.fn>;
let animate: ReturnType<typeof vi.spyOn>;
let media: MediaQueryList;
let preferenceChange: (() => void) | undefined;
const intersect = (index: number, target: Element, isIntersecting: boolean): void => {
  observers[index]!.callback([{ target, isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver);
};
const enter = (target: Element): void => intersect(0, target, true);
const leave = (target: Element): void => intersect(1, target, false);
const setupTarget = (html = '<section class="reveal"></section>'): HTMLElement => {
  document.body.innerHTML = html;
  cleanup = initScrollReveals();
  return document.querySelector<HTMLElement>('section')!;
};
const savedIO = window.IntersectionObserver;

beforeEach(() => {
  __setReducedMotion(false);
  document.body.innerHTML = '';
  observers = [];
  preferenceChange = undefined;
  cancel = vi.fn();
  animate = vi.spyOn(HTMLElement.prototype, 'animate').mockImplementation(() => ({
    cancel, finished: new Promise(() => {})
  } as unknown as Animation));
  const originalMatchMedia = window.matchMedia;
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
    media = originalMatchMedia(query);
    media.addEventListener = vi.fn((_type, handler) => { preferenceChange = handler as () => void; });
    media.removeEventListener = vi.fn();
    return media;
  });
  window.IntersectionObserver = class {
    observe = vi.fn(); unobserve = vi.fn(); disconnect = vi.fn();
    constructor(public callback: IntersectionObserverCallback, public options?: IntersectionObserverInit) { observers.push(this); }
  } as unknown as typeof IntersectionObserver;
});
afterEach(() => {
  cleanup?.(); cleanup = undefined;
  vi.restoreAllMocks(); window.IntersectionObserver = savedIO; __setReducedMotion(false);
});

describe('021 replayable scrolling reveals', () => {
  it('deduplicates staggered children and never animates their parent', () => {
    document.body.innerHTML = '<div class="info-section"><div data-reveal-stagger><figure class="reveal"></figure><figure class="reveal"></figure></div></div>';
    expect(revealTargets().map((e) => e.tagName)).toEqual(['FIGURE', 'FIGURE']);
  });
  it('keeps ordinary standalone sections as targets', () => {
    document.body.innerHTML = '<section class="below-portal"><a href="#">link</a></section>';
    expect(revealTargets()).toEqual([document.querySelector('section')]);
  });
  it('does not replay while already inside the viewport', () => {
    const el = setupTarget(); enter(el); enter(el);
    expect(animate).toHaveBeenCalledTimes(1);
    expect(el.classList.contains('is-visible')).toBe(true);
    expect(animate.mock.calls[0][1]).toMatchObject({ duration: 560, fill: 'backwards' });
    expect(animate.mock.calls[0][0]).toEqual([{ opacity: .12, transform: 'translateY(24px)' }, { opacity: 1, transform: 'none' }]);
    observers.forEach((observer) => expect(observer.unobserve).not.toHaveBeenCalled());
  });
  it('replays on every complete exit and re-entry', () => {
    const el = setupTarget(); enter(el);
    for (let i = 0; i < 3; i++) { leave(el); enter(el); }
    expect(animate).toHaveBeenCalledTimes(4);
    expect(cancel).toHaveBeenCalledTimes(3);
  });
  it('uses separate entry and buffered exit boundaries to prevent edge flicker', () => {
    const el = setupTarget(); enter(el);
    expect(observers[0]!.options?.rootMargin).toBe('0px 0px -32px 0px');
    expect(observers[1]!.options?.rootMargin).toBe('64px 0px 64px 0px');
    for (let i = 0; i < 5; i++) { intersect(0, el, false); enter(el); }
    expect(animate).toHaveBeenCalledTimes(1);
    expect(cancel).not.toHaveBeenCalled();
  });
  it('a complete exit cancels a delayed reveal without hiding content', () => {
    const el = setupTarget(); enter(el); leave(el);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(el.classList.contains('is-visible')).toBe(true);
    expect(el.style.opacity).toBe(''); expect(el.style.transform).toBe('');
  });
  it('old animation rejection cannot remove a newer replay from active tracking', async () => {
    let rejectOld!: (reason?: unknown) => void;
    animate.mockImplementationOnce(() => ({ cancel, finished: new Promise((_resolve, reject) => { rejectOld = reject; }) } as unknown as Animation));
    const el = setupTarget(); enter(el); leave(el); enter(el);
    rejectOld(new Error('cancelled')); await Promise.resolve();
    window.dispatchEvent(new Event('pagehide'));
    expect(cancel).toHaveBeenCalledTimes(2);
  });
  it('a normally finished animation can replay without cancelling the finished instance', async () => {
    animate.mockImplementationOnce(() => ({ cancel, finished: Promise.resolve() } as unknown as Animation));
    const el = setupTarget(); enter(el); await Promise.resolve(); leave(el); enter(el);
    expect(animate).toHaveBeenCalledTimes(2); expect(cancel).not.toHaveBeenCalled();
  });
  it('reduced motion stays static through repeated entries', () => {
    __setReducedMotion(true); const el = setupTarget(); enter(el); leave(el); enter(el);
    expect(animate).not.toHaveBeenCalled(); expect(el.classList.contains('is-visible')).toBe(true);
  });
  it('turning on reduced motion cancels active reveals and blocks replays', () => {
    const el = setupTarget(); enter(el);
    Object.defineProperty(media, 'matches', { value: true, configurable: true }); preferenceChange?.();
    expect(cancel).toHaveBeenCalledTimes(1);
    leave(el); enter(el); expect(animate).toHaveBeenCalledTimes(1);
  });
  it('no observer is a readable static fallback', () => {
    Reflect.deleteProperty(window, 'IntersectionObserver');
    const el = setupTarget();
    expect(el.classList.contains('is-visible')).toBe(true); expect(animate).not.toHaveBeenCalled();
  });
  it('an undefined observer is also a readable static fallback', () => {
    window.IntersectionObserver = undefined as unknown as typeof IntersectionObserver;
    const el = setupTarget(); expect(el.classList.contains('is-visible')).toBe(true);
  });
  it('a failed animation API never hides content on any entry', () => {
    animate.mockImplementation(() => { throw new Error('unavailable'); });
    const el = setupTarget(); expect(() => { enter(el); leave(el); enter(el); }).not.toThrow();
    expect(el.classList.contains('is-visible')).toBe(true);
  });
  it('a missing animation API leaves content visible', () => {
    const el = setupTarget(); Object.defineProperty(el, 'animate', { value: undefined });
    enter(el); leave(el); enter(el);
    expect(el.classList.contains('is-visible')).toBe(true); expect(animate).not.toHaveBeenCalled();
  });
  it('focusing an entering control cancels its fade immediately', () => {
    const el = setupTarget('<section class="reveal"><button>act</button></section>'); enter(el);
    document.querySelector('button')!.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(cancel).toHaveBeenCalledTimes(1);
  });
  it('does not fade an already focused control when scrolling back', () => {
    const el = setupTarget('<section class="reveal"><button>act</button></section>'); enter(el); leave(el);
    document.querySelector('button')!.focus(); enter(el);
    expect(animate).toHaveBeenCalledTimes(1);
    document.querySelector('button')!.blur(); leave(el); enter(el);
    expect(animate).toHaveBeenCalledTimes(2);
  });
  it('pagehide cancels reveals, and does not replay a still-visible target on restoration', () => {
    const el = setupTarget(); enter(el); window.dispatchEvent(new Event('pagehide'));
    enter(el); expect(cancel).toHaveBeenCalledTimes(1); expect(animate).toHaveBeenCalledTimes(1);
    leave(el); enter(el); expect(animate).toHaveBeenCalledTimes(2);
  });
  it('a hidden document cancels active reveals and does not animate new entries', () => {
    const el = setupTarget(); enter(el);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange')); leave(el); enter(el);
    expect(cancel).toHaveBeenCalledTimes(1); expect(animate).toHaveBeenCalledTimes(1);
  });
  it('caps stagger delay and preserves timings for replay', () => {
    document.body.innerHTML = '<div data-reveal-stagger>' + '<figure></figure>'.repeat(5) + '</div>';
    cleanup = initScrollReveals(); const el = document.querySelectorAll('figure')[4]!;
    enter(el); leave(el); enter(el);
    for (const call of animate.mock.calls) expect(call[1]).toMatchObject({ duration: 560, delay: 135, fill: 'backwards' });
  });
  it('cleanup disconnects both observers and ignores queued callbacks', () => {
    const el = setupTarget(); enter(el); cleanup!();
    observers.forEach((observer) => expect(observer.disconnect).toHaveBeenCalledTimes(1));
    expect(media.removeEventListener).toHaveBeenCalled();
    leave(el); enter(el); expect(animate).toHaveBeenCalledTimes(1);
    cleanup = undefined;
  });
});
