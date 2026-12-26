import { vi } from 'vitest';

/** Vitest 全局桩：统一 matchMedia / IntersectionObserver / 动画 API 行为。 */
type Listener = (event: Event) => void;

interface MediaStub {
  matches: boolean;
  media: string;
  onchange: unknown;
  addEventListener(type: string, listener: Listener): void;
  removeEventListener(type: string, listener: Listener): void;
  addListener(listener: Listener): void;
  removeListener(listener: Listener): void;
  dispatchEvent(event: Event): boolean;
}

let reduced = false;

export const __setReducedMotion = (value: boolean): void => { reduced = value; };

const mediaStub = (query: string): MediaStub => ({
  matches: query.includes('prefers-reduced-motion') ? reduced : false,
  media: query,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false
});

vi.stubGlobal('matchMedia', (query: string): MediaStub => mediaStub(query));

class IOStub {
  static last: IOStub | null = null;
  callback: (entries: unknown[]) => void;
  constructor(callback: (entries: unknown[]) => void) {
    this.callback = callback;
    IOStub.last = this;
  }
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
  takeRecords(): unknown[] { return []; }
}
vi.stubGlobal('IntersectionObserver', IOStub as unknown as typeof IntersectionObserver);

// Always stub animations: Happy DOM 20 supplies its own timing, unlike earlier versions.
// Unit tests exercise app completion logic; real animation behavior is covered in the browser.
if (typeof HTMLElement !== 'undefined') {
  HTMLElement.prototype.animate = function animate(): Animation {
    return {
      finished: Promise.resolve(),
      cancel: () => {},
      finish: () => {}
    } as unknown as Animation;
  };
}
