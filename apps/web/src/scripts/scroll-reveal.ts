/** 021: replay viewport-triggered reveals after a complete exit, never scrub reading text.
 * Animate only leaf targets: never multiply an animated parent's opacity by its children.
 * No scroll listener, perpetual rAF or hidden pending class; natural CSS stays readable.
 */
const selector = '.reveal,[data-reveal-stagger],.glass-tools,.info-section,.below-portal';

export function revealTargets(root: ParentNode = document): HTMLElement[] {
  const candidates = new Set<HTMLElement>();
  root.querySelectorAll<HTMLElement>(selector).forEach((element) => {
    if (element.matches('[data-reveal-stagger],.glass-tools')) {
      [...element.children].forEach((child) => { if (child instanceof HTMLElement) candidates.add(child); });
    } else candidates.add(element);
  });
  return [...candidates].filter((element) => ![...candidates].some((other) => other !== element && element.contains(other)));
}

export function initScrollReveals(): () => void {
  const targets = revealTargets();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const active = new Map<HTMLElement, Animation>();
  const entered = new WeakSet<HTMLElement>();
  let disposed = false;
  // Delete before cancelling: an old finished/rejected promise must not clear a new replay.
  const cancelTarget = (element: HTMLElement): void => {
    const animation = active.get(element);
    active.delete(element);
    animation?.cancel();
  };
  const cancel = (): void => { [...active.keys()].forEach(cancelTarget); };
  let observer: IntersectionObserver | undefined;
  let exitObserver: IntersectionObserver | undefined;
  const show = (element: HTMLElement): void => {
    if (disposed || entered.has(element)) return;
    entered.add(element);
    element.classList.add('is-visible');
    if (reduced.matches || document.hidden || element.contains(document.activeElement) || typeof element.animate !== 'function') return;
    const grouped = element.parentElement?.matches('[data-reveal-stagger],.glass-tools');
    const index = grouped ? [...element.parentElement!.children].indexOf(element) : 0;
    try {
      const animation = element.animate([
        { opacity: 0.12, transform: 'translateY(24px)' },
        { opacity: 1, transform: 'none' }
      ], { duration: 560, delay: Math.min(index, 3) * 45, easing: 'cubic-bezier(.22,.61,.2,1)', fill: 'backwards' });
      active.set(element, animation);
      const settle = (): void => { if (active.get(element) === animation) active.delete(element); };
      animation.finished.then(settle, settle);
    } catch { /* Motion must never be a prerequisite for readable content. */ }
  };
  if (typeof window.IntersectionObserver === 'function') {
    observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => { if (entry.isIntersecting) show(entry.target as HTMLElement); });
    }, { threshold: 0, rootMargin: '0px 0px -32px 0px' });
    // A separate, wider exit boundary prevents the animated 24px translation or tiny
    // edge scrolls from rearming the same reveal. Never fade an outgoing element.
    exitObserver = new IntersectionObserver((entries) => {
      if (disposed) return;
      entries.forEach((entry) => {
        if (!entry.isIntersecting) {
          const element = entry.target as HTMLElement;
          entered.delete(element);
          cancelTarget(element);
        }
      });
    }, { threshold: 0, rootMargin: '64px 0px 64px 0px' });
    targets.forEach((element) => { observer!.observe(element); exitObserver!.observe(element); });
  } else targets.forEach((element) => element.classList.add('is-visible'));

  const onPreference = (): void => { if (reduced.matches) cancel(); };
  const onHidden = (): void => { if (document.hidden) cancel(); };
  const onFocus = (event: FocusEvent): void => {
    if (!(event.target instanceof Node)) return;
    active.forEach((_animation, element) => {
      if (element.contains(event.target as Node)) cancelTarget(element);
    });
  };
  reduced.addEventListener?.('change', onPreference);
  document.addEventListener('visibilitychange', onHidden);
  document.addEventListener('focusin', onFocus);
  window.addEventListener('pagehide', cancel);
  return () => {
    disposed = true;
    observer?.disconnect(); exitObserver?.disconnect(); cancel();
    reduced.removeEventListener?.('change', onPreference);
    document.removeEventListener('visibilitychange', onHidden);
    document.removeEventListener('focusin', onFocus);
    window.removeEventListener('pagehide', cancel);
  };
}
