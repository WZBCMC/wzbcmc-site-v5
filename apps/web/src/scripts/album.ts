/**
 * 校园画册的灯箱。书脊旁的游标尺在 ruler.ts，总平面的换色在 plan.ts。
 * 先用页面上已经有的小图从原位放大，原图解码好以后再换上去；关闭时缩回当前这张的位置。
 */
const pad = (value: number): string => String(value).padStart(2, '0');

/** 从页面上被裁切的小图过渡到完整照片：先缩放到能盖住小图，再用 clip-path 裁掉多出来的边 */
export function zoomFrom(thumb: DOMRect, full: DOMRect): Keyframe {
  const scale = Math.max(thumb.width / full.width, thumb.height / full.height);
  const x = thumb.left + thumb.width / 2 - (full.left + full.width / 2), y = thumb.top + thumb.height / 2 - (full.top + full.height / 2);
  const cutX = Math.max(0, (full.width - thumb.width / scale) / 2), cutY = Math.max(0, (full.height - thumb.height / scale) / 2);
  return { transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${scale.toFixed(4)})`, clipPath: `inset(${cutY.toFixed(1)}px ${cutX.toFixed(1)}px)` };
}

export function initLightbox(): void {
  const dialog = document.querySelector<HTMLDialogElement>('[data-lightbox]');
  const links = [...document.querySelectorAll<HTMLAnchorElement>('[data-zoom]')];
  const view = dialog?.querySelector<HTMLElement>('[data-light-view]');
  const image = dialog?.querySelector<HTMLImageElement>('[data-light-image]');
  if (!dialog || !view || !image || !links.length || typeof dialog.showModal !== 'function') return;
  const count = dialog.querySelector<HTMLElement>('[data-light-count]'), caption = dialog.querySelector<HTMLElement>('[data-light-caption]');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let index = 0, closing = false;

  const thumbOf = (i: number): HTMLImageElement | null => links[i]?.querySelector('img') ?? null;
  const show = (next: number): void => {
    index = (next + links.length) % links.length;
    const link = links[index], thumb = thumbOf(index);
    if (!link) return;
    view.classList.remove('is-full');
    image.width = Number(thumb?.getAttribute('width') ?? 0); image.height = Number(thumb?.getAttribute('height') ?? 0);
    image.alt = thumb?.alt || '放大查看校园复建照片';
    image.src = thumb?.currentSrc || link.href;
    if (image.src !== link.href) {
      const wanted = index, sharp = new Image();
      sharp.src = link.href;
      sharp.decode?.().then(() => { if (wanted === index) image.src = link.href; }, () => undefined);
    }
    if (count) count.textContent = `${pad(index + 1)}/${pad(links.length)}`;
    if (caption) caption.textContent = [link.dataset.name, link.dataset.note].filter(Boolean).join('，');
  };
  const visible = (rect: DOMRect | undefined): rect is DOMRect => !!rect && rect.width > 0 && rect.bottom > 0 && rect.top < innerHeight;
  const slide = (from: number): void => {
    if (reduced.matches || typeof image.animate !== 'function') return;
    image.animate([{ opacity: 0, transform: `translateX(${from}px)` }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.22,.61,.2,1)' });
  };
  const open = (i: number): void => {
    show(i);
    try { dialog.showModal(); } catch { location.href = links[i]!.href; return; }
    const thumb = links[i]?.getBoundingClientRect();
    if (reduced.matches || typeof image.animate !== 'function' || !visible(thumb)) return;
    image.animate([zoomFrom(thumb, image.getBoundingClientRect()), { transform: 'none', clipPath: 'inset(0px 0px)' }], { duration: 460, easing: 'cubic-bezier(.2,.8,.2,1)' });
  };
  const close = (): void => {
    if (closing || !dialog.open) return;
    const link = links[index];
    link?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    const finish = (): void => { closing = false; delete dialog.dataset.closing; dialog.close(); link?.focus({ preventScroll: true }); };
    const thumb = link?.getBoundingClientRect();
    if (reduced.matches || typeof image.animate !== 'function' || !visible(thumb) || view.classList.contains('is-full')) { finish(); return; }
    closing = true; dialog.dataset.closing = '';
    image.animate([{ transform: 'none', clipPath: 'inset(0px 0px)' }, zoomFrom(thumb, image.getBoundingClientRect())], { duration: 300, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' })
      .finished.then((animation) => { finish(); animation.cancel(); }, finish);
  };

  links.forEach((link, i) => {
    link.setAttribute('aria-haspopup', 'dialog');
    link.addEventListener('click', (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault(); open(i);
    });
  });
  dialog.querySelector('[data-light-prev]')?.addEventListener('click', () => { show(index - 1); slide(-36); });
  dialog.querySelector('[data-light-next]')?.addEventListener('click', () => { show(index + 1); slide(36); });
  dialog.querySelector('[data-light-close]')?.addEventListener('click', close);
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); close(); });
  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft') { show(index - 1); slide(-36); }
    if (event.key === 'ArrowRight') { show(index + 1); slide(36); }
  });
  // 点照片放大到原尺寸，点旁边的空白关闭
  let startX = 0, startY = 0, swiped = false;
  view.addEventListener('pointerdown', (event) => { startX = event.clientX; startY = event.clientY; swiped = false; });
  view.addEventListener('pointerup', (event) => {
    const dx = event.clientX - startX, dy = event.clientY - startY;
    if (event.pointerType !== 'touch' || view.classList.contains('is-full') || Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
    swiped = true; show(index + (dx < 0 ? 1 : -1)); slide(dx < 0 ? 36 : -36);
  });
  view.addEventListener('click', (event) => {
    if (swiped) { swiped = false; return; }
    if (event.target === image || view.classList.contains('is-full')) view.classList.toggle('is-full');
    else close();
  });
}

initLightbox();
