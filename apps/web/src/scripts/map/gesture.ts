/** 鼠标、触屏、触控笔合在一份手势里：拖、双指捏和转、滚轮、点一下、连点两下。2D 和 3D 共用 */
export interface Moves {
  start?(): void;
  drag(dx: number, dy: number, from: { readonly other: boolean }): void;
  /** 双指：缩放倍数、转了几度、中心移动了多少、中心在哪 */
  pinch(factor: number, turn: number, dx: number, dy: number, x: number, y: number): void;
  wheel(factor: number, x: number, y: number): void;
  tap(x: number, y: number): void; twice(x: number, y: number): void;
  /** 松手时还有多快（像素每毫秒） */ end(vx: number, vy: number, from: { readonly other: boolean }): void;
}
const SLOP = 7;
export function listen(el: HTMLElement, moves: Moves): () => void {
  const points = new Map<number, { x: number; y: number }>(), off = new AbortController(), on = { signal: off.signal };
  let moved = false, other = false, vx = 0, vy = 0, time = 0, startX = 0, startY = 0, tapped = 0, tapX = 0, tapY = 0, many = false, pinch: { gap: number; angle: number; x: number; y: number } | undefined, later = 0;
  const fresh = new Set<number>();
  const local = (event: MouseEvent): { x: number; y: number } => { const box = el.getBoundingClientRect(); return { x: event.clientX - box.left, y: event.clientY - box.top }; };
  const measure = (): typeof pinch => { const [a, b] = [...points.values()]; return a && b ? { gap: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)), angle: Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : undefined; };
  /** 双指：每根手指各报各的，等都报了再算一次。报一根算一次的话，平着移也会一缩一放 */
  const both = (): void => {
    cancelAnimationFrame(later); later = 0; if (!fresh.size) return; fresh.clear();
    const next = measure(); if (!next || !pinch) return;
    const turn = ((next.angle - pinch.angle + 540) % 360) - 180, was = pinch; pinch = next;
    moves.pinch(next.gap / was.gap, turn, next.x - was.x, next.y - was.y, next.x, next.y);
  };
  el.addEventListener('pointerdown', (event) => {
    if (event.target instanceof Element && event.target.closest('a, button')) return;
    both(); const point = local(event);
    points.set(event.pointerId, point);
    try { el.setPointerCapture(event.pointerId); } catch { /* 指针已经抬起 */ }
    if (points.size === 1) { moved = false; many = false; startX = point.x; startY = point.y; other = event.button === 2 || event.button === 1 || event.shiftKey || event.ctrlKey || event.metaKey; moves.start?.(); } else { many = true; moved = true; }
    vx = vy = 0; time = event.timeStamp; pinch = measure();
  }, on);
  el.addEventListener('pointermove', (event) => {
    const was = points.get(event.pointerId);
    if (!was) return;
    const point = local(event);
    points.set(event.pointerId, point);
    if (points.size > 1) {
      fresh.add(event.pointerId);
      if (fresh.size === points.size) both(); else if (!later) later = requestAnimationFrame(both); // 另一根没动，也不拖过这一帧
      return;
    }
    if (!moved) { if (Math.hypot(point.x - startX, point.y - startY) < SLOP) { points.set(event.pointerId, was); return; } moved = true; el.dataset.grab = ''; }
    const dx = point.x - was.x, dy = point.y - was.y, gone = Math.max(1, event.timeStamp - time);
    vx = vx * .6 + dx / gone * .4; vy = vy * .6 + dy / gone * .4; time = event.timeStamp;
    moves.drag(dx, dy, { other });
  }, on);
  const up = (event: PointerEvent): void => {
    if (!points.has(event.pointerId)) return;
    both(); points.delete(event.pointerId);
    pinch = measure();
    if (points.size) { vx = vy = 0; return; }
    delete el.dataset.grab;
    if (!moved) {
      if (event.type !== 'pointerup' || event.button > 0) return;
      const { x, y } = local(event), again = event.timeStamp - tapped < 320 && Math.hypot(x - tapX, y - tapY) < 28;
      tapped = again ? 0 : event.timeStamp; tapX = x; tapY = y;
      if (again) moves.twice(x, y); else moves.tap(x, y);
    } else if (!many) { const still = event.timeStamp - time > 60; moves.end(still ? 0 : vx, still ? 0 : vy, { other }); } else moves.end(0, 0, { other });
  };
  el.addEventListener('pointerup', up, on); el.addEventListener('pointercancel', up, on); el.addEventListener('lostpointercapture', up, on);
  el.addEventListener('contextmenu', (event) => event.preventDefault(), on);
  // 触控板捏合会变成带 Ctrl 的滚轮，步子小，放大一些
  el.addEventListener('wheel', (event) => {
    event.preventDefault();
    const { x, y } = local(event), step = event.deltaY * (event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? 400 : 1);
    moves.wheel(Math.exp(-Math.max(-240, Math.min(240, step)) * (event.ctrlKey ? .01 : .0022)), x, y);
  }, { ...on, passive: false });
  return () => { off.abort(); cancelAnimationFrame(later); };
}
