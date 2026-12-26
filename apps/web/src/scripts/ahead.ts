/**
 * 首屏以下的大图。
 * 1. 标了 data-ahead 的图，离画面还有一屏时就取回并解码好，滚到跟前不用现场解码，画面不会顿一下。
 * 2. 「三步，走进来」和收尾的背景：页面里始终只有当前天色那一张。换天色时先备好新的再淡入，旧的随后拿掉。
 */
import { isSky, type Sky } from '../lib/sky';

/** 取回并解码；失败也算结束，不拦着后面的事 */
const decoded = (image: HTMLImageElement): Promise<void> => {
  image.loading = 'eager';
  return typeof image.decode === 'function' ? image.decode().catch(() => undefined) : Promise.resolve();
};

export function initAhead(root: ParentNode = document): void {
  if (typeof IntersectionObserver !== 'function') return;
  const watch = new IntersectionObserver((list) => {
    for (const { isIntersecting, target } of list) if (isIntersecting) { watch.unobserve(target); void decoded(target as HTMLImageElement); }
  }, { rootMargin: '100% 0px' });
  root.querySelectorAll('img[data-ahead]').forEach((image) => watch.observe(image));
}

export type SkySources = Readonly<Record<Sky, readonly [src: string, srcset: string, alt?: string]>>;
const dress = (image: HTMLImageElement, [src, srcset, alt]: SkySources[Sky]): void => { image.srcset = srcset; image.src = src; if (alt) image.alt = alt; };

/** 把一块背景换成 sky 那一张 */
export async function changeSkyPhoto(frame: HTMLElement, sky: Sky): Promise<void> {
  const sources = JSON.parse(frame.dataset.skyPhoto ?? '{}') as Partial<SkySources>, next = sources[sky];
  const old = [...frame.querySelectorAll('img')].at(-1);
  if (!next || !old || frame.dataset.sky === sky) return;
  frame.dataset.sky = sky;
  const { top, bottom } = frame.getBoundingClientRect();
  // 离得还远：只换地址，等快滚到了再取
  if (top > innerHeight * 2 || bottom < -innerHeight) { dress(old, next); return; }
  const image = old.cloneNode() as HTMLImageElement;
  dress(image, next);
  await decoded(image);
  if (frame.dataset.sky !== sky) return; // 等图的时候又变了，只认最后一次
  frame.append(image);
  const clear = (): void => { [...frame.querySelectorAll('img')].forEach((other) => { if (other !== image) other.remove(); }); };
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || typeof image.animate !== 'function') { clear(); return; }
  image.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 900, easing: 'ease' }).finished.then(clear, clear);
}

export function initSkyPhotos(): void {
  const frames = [...document.querySelectorAll<HTMLElement>('[data-sky-photo]')], page = document.documentElement;
  if (frames.length) document.addEventListener('sky:change', () => { const sky = page.dataset.sky; if (isSky(sky)) frames.forEach((frame) => void changeSkyPhoto(frame, sky)); });
}

initAhead();
initSkyPhotos();
