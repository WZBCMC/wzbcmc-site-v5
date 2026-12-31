/**
 * 014 双区域轮播的严格 TypeScript 移植：独立校园 viewers。
 * 仅在可见且无人操作时自动播放；不使用第三方轮播库；不伪造服务数据。
 * 无脚本时 HTML 原生保留首图；WAAPI 缺失时仅退化为直接切换。
 */
export interface CarouselController {
  readonly root: HTMLElement;
  current(): number;
  select(index: number, manual?: boolean): Promise<void>;
  setPointerOver(over: boolean): void;
}

interface SlideInfo {
  el: HTMLElement;
  img: HTMLImageElement;
  caption: string;
}

const reducedQuery = (): MediaQueryList => matchMedia('(prefers-reduced-motion: reduce)');

/** 横向交接时长（019 由 680ms 收紧到 560ms，跟随自动切换提速）。 */
export const SLIDE_MS = 560;

/** data-transition="fade" 时的淡化时长：全屏大图用淡化，不做整屏横移。 */
export const FADE_MS = 900;

/** 自动切换默认停留（019 由 7000ms 收紧）；页面可用 data-interval 覆盖。 */
export const SLIDE_INTERVAL_MS = 4500;

/**
 * 交接方向：+1 = 向“下一张”推进（轨道向左走、新图自右侧进入），-1 = 后退。
 * 取较短路径，圆点跳转与首尾环绕都符合直觉（末张→首张仍算前进）。
 */
export const slideDirection = (current: number, target: number, count: number): 1 | -1 => {
  const step = ((target - current) % count + count) % count;
  return step === 0 || step <= count - step ? 1 : -1;
};

export function initCarousels(scope: ParentNode = document): CarouselController[] {
  const reduced = reducedQuery();
  const controllers: CarouselController[] = [];
  scope.querySelectorAll<HTMLElement>('[data-carousel]').forEach((root) => {
    const slideEls = [...root.querySelectorAll<HTMLElement>('[data-slide]')];
    const media = root.querySelector<HTMLElement>('.stage-media');
    const status = root.querySelector<HTMLElement>('[data-carousel-status]');
    const help = root.querySelector<HTMLElement>('[data-carousel-help]');
    const fallback = root.querySelector<HTMLAnchorElement>('.carousel-fallback');
    const dots = root.querySelector<HTMLElement>('[data-carousel-dots]');
    const countEl = root.querySelector<HTMLElement>('[data-slide-count]');
    const captionEl = root.querySelector<HTMLElement>('[data-slide-caption]');
    if (!slideEls.length || !media || !status) return;
    const slides: SlideInfo[] = slideEls.map((el) => ({
      el,
      img: el.querySelector('img') as HTMLImageElement,
      caption: el.dataset.caption ?? ''
    }));
    const interval = Number(root.dataset.interval) || SLIDE_INTERVAL_MS;
    const fade = root.dataset.transition === 'fade';
    const toggle = root.querySelector<HTMLButtonElement>('[data-carousel-toggle]');
    root.style.setProperty('--slide-duration', `${interval}ms`);
    let current = 0, requested = 0, requestId = 0, timer: ReturnType<typeof setTimeout> | null = null, transition: { finished: Promise<void>; finish: () => void } | null = null;
    let userPaused = false, visible = false, hovered = false, focusPaused = false;
    let busy = false, suspended = false, cancelLoad: (() => void) | null = null, touchStart: { x: number; y: number; id: number } | null = null;

    const say = (message: string, error = false): void => {
      status.textContent = message;
      status.dataset.state = error ? 'error' : 'info';
      if (fallback) fallback.hidden = !error;
    };
    root.tabIndex = 0;
    if (help) { help.hidden = false; root.setAttribute('aria-describedby', help.id); }
    const clearTimer = (): void => { if (timer !== null) { clearTimeout(timer); timer = null; } };
    const canPlay = (): boolean => !userPaused && visible && !hovered && !focusPaused && !busy && !suspended && !document.hidden && !reduced.matches;
    const sync = (): void => {
      clearTimer();
      const playing = canPlay();
      root.dataset.playback = reduced.matches ? 'reduced' : playing ? 'playing' : 'paused';
      root.dataset.userPaused = String(userPaused);
      if (toggle) {
        toggle.hidden = reduced.matches; // 本来就不会自动切换，不需要暂停键
        toggle.toggleAttribute('data-paused', userPaused);
        toggle.setAttribute('aria-label', userPaused ? '继续轮播' : '暂停轮播');
      }
      if (playing) timer = setTimeout(() => { void select(current + 1, false); }, interval);
    };
    const loadImage = (img: HTMLImageElement): Promise<void> => new Promise((resolve, reject) => {
      let deadline: ReturnType<typeof setTimeout>;
      const cleanup = (): void => {
        clearTimeout(deadline);
        img.removeEventListener('load', loaded);
        img.removeEventListener('error', failed);
        if (cancelLoad === failed) cancelLoad = null;
      };
      const done = (): void => { cleanup(); resolve(); };
      const failed = (): void => { cleanup(); reject(new Error('Image unavailable or superseded')); };
      const loaded = (): void => {
        if (!img.naturalWidth) { failed(); return; }
        if (typeof img.decode === 'function') img.decode().then(done, () => (img.naturalWidth ? done() : failed()));
        else done();
      };
      cancelLoad = failed;
      deadline = setTimeout(failed, 10000);
      img.addEventListener('load', loaded, { once: true });
      img.addEventListener('error', failed, { once: true });
      img.loading = 'eager';
      if (img.complete) { if (img.naturalWidth) loaded(); else failed(); }
    });
    // 两张真实幻灯片在横向交接时共享同一裁剪视口；迟来的点选替换目标而非打断进行中的动作。
    // 页面已经写好按钮（例如带缩略图的）就直接用，否则生成圆点。
    const authored = dots ? [...dots.querySelectorAll<HTMLButtonElement>('[data-carousel-dot]')] : [];
    const buttons: (HTMLButtonElement | null)[] = slides.map((slide, i) => {
      if (!slide.el.id) slide.el.id = `${media.id}-slide-${i + 1}`;
      if (!dots) return null;
      const existing = authored[i];
      if (existing) { existing.setAttribute('aria-controls', slide.el.id); return existing; }
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'carousel-dot';
      button.dataset.carouselDot = String(i);
      button.setAttribute('aria-label', `第 ${i + 1} 张：${slide.caption}`);
      button.setAttribute('aria-controls', slide.el.id);
      button.title = slide.caption;
      dots.append(button);
      return button;
    });
    const tidySlides = (): void => slides.forEach((slide, i) => {
      slide.el.hidden = i !== current;
      if (i === current) slide.el.removeAttribute('aria-hidden');
      else slide.el.setAttribute('aria-hidden', 'true');
    });
    const updateCurrent = (target: number): void => {
      current = target;
      root.dataset.currentSlide = String(current);
      if (countEl) countEl.textContent = `${String(current + 1).padStart(2, '0')} / ${String(slides.length).padStart(2, '0')}`;
      if (captionEl) captionEl.textContent = slides[current]?.caption ?? '';
      buttons.forEach((button, i) => {
        if (!button) return;
        if (i === current) button.setAttribute('aria-current', 'true');
        else button.removeAttribute('aria-current');
      });
      root.dispatchEvent(new CustomEvent('carousel:change', { detail: { index: current } }));
    };
    const finishMotion = (): void => { transition?.finish(); };
    const moveTo = (target: number): Promise<void> => {
      const outgoing = slides[current], incoming = slides[target];
      if (!outgoing || !incoming) return Promise.resolve();
      const direction = slideDirection(current, target, slides.length);
      updateCurrent(target);
      tidySlides();
      if (reduced.matches || !visible || document.hidden || typeof incoming.el.animate !== 'function') return Promise.resolve();
      outgoing.el.hidden = false; // 视觉上仍在场，仅对辅助技术隐藏。
      root.dataset.transitioning = 'true';
      const active: Animation[] = [];
      let resolve: (() => void) | null = null;
      let settled = false;
      const finished = new Promise<void>((done) => { resolve = done; });
      const state = { finished, finish: (): void => {
        if (settled) return;
        settled = true;
        // 取消变换前先隐藏退场幻灯片，避免闪现。
        tidySlides();
        incoming.el.style.removeProperty('z-index');
        active.forEach((animation) => animation.cancel());
        root.dataset.transitioning = 'false';
        if (transition === state) transition = null;
        resolve?.();
      } };
      transition = state;
      try {
        const timing: KeyframeAnimationOptions = { duration: SLIDE_MS, easing: 'cubic-bezier(.22,.61,.36,1)', fill: 'both' };
        const exit = direction === 1 ? -100 : 100;
        const enter = direction === 1 ? 100 : -100;
        if (fade) {
          incoming.el.style.zIndex = '1'; // 新图盖在旧图上淡入，中间不会露出底色
          active.push(incoming.el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, easing: 'ease', fill: 'both' }));
        } else {
          active.push(outgoing.el.animate([{ transform: 'translateX(0%)' }, { transform: `translateX(${exit}%)` }], timing));
          active.push(incoming.el.animate([{ transform: `translateX(${enter}%)` }, { transform: 'translateX(0%)' }], timing));
        }
        Promise.all(active.map((animation) => animation.finished)).then(() => state.finish(), () => state.finish());
      } catch { state.finish(); } // WAAPI 缺失时保留所选图片可读。
      return finished;
    };
    const select = async (index: number, manual = true): Promise<void> => {
      requested = ((index % slides.length) + slides.length) % slides.length;
      const target = requested, id = ++requestId;
      cancelLoad?.(); clearTimer();
      busy = true; sync(); media.setAttribute('aria-busy', 'true');
      say(manual && target !== current ? '正在加载实景图…' : '');
      try {
        const slide = slides[target];
        if (!slide) return;
        if (target !== current || !slide.img.naturalWidth) await loadImage(slide.img);
        if (id !== requestId) return;
        if (transition) await transition.finished;
        if (id !== requestId) return;
        if (!manual && (userPaused || hovered || focusPaused || reduced.matches || !visible || suspended || document.hidden)) { requested = current; return; }
        if (target !== current) await moveTo(target);
        if (id !== requestId) return;
        say(manual ? `第 ${current + 1} 张：${slides[current]?.caption ?? ''}` : '');
      } catch {
        if (id !== requestId) return;
        requested = current; userPaused = true;
        say('图片加载失败，已保留当前画面并暂停轮播。可点击其他缩略图、使用方向键或左右滑动切换，也可前往校园画册。', true);
      } finally {
        if (id === requestId) { busy = false; media.removeAttribute('aria-busy'); sync(); }
      }
    };
    buttons.forEach((button, i) => button?.addEventListener('click', () => { void select(i); }));
    const setPaused = (value: boolean): void => {
      userPaused = value;
      say(userPaused ? '自动轮播已暂停，再按空格键继续。' : '已恢复自动轮播，移开鼠标或焦点后继续切换。');
      sync();
    };
    toggle?.addEventListener('click', () => setPaused(!userPaused));
    root.addEventListener('keydown', (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const dot = target?.closest('[data-carousel-dot]');
      if (event.target !== root && !dot) return;
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault();
        const base = dot ? Number(dot.getAttribute('data-carousel-dot') ?? 0) : requested;
        const next = ((base + (event.key === 'ArrowRight' ? 1 : -1)) % slides.length + slides.length) % slides.length;
        if (dot) buttons[next]?.focus();
        void select(next);
      } else if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        const next = event.key === 'Home' ? 0 : slides.length - 1;
        if (dot) buttons[next]?.focus();
        void select(next);
      } else if (event.key === ' ' && !dot) {
        event.preventDefault();
        setPaused(!userPaused);
      }
    });
    root.addEventListener('pointerenter', (event) => { if (event.pointerType === 'mouse') { hovered = true; sync(); } });
    root.addEventListener('pointerleave', () => { hovered = false; sync(); });
    root.addEventListener('focusin', () => { focusPaused = true; sync(); });
    root.addEventListener('focusout', (event) => { if (!root.contains(event.relatedTarget as Node | null)) { focusPaused = false; sync(); } });
    media.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'touch') touchStart = { x: event.clientX, y: event.clientY, id: event.pointerId };
    });
    media.addEventListener('pointerup', (event) => {
      if (!touchStart || touchStart.id !== event.pointerId) return;
      const dx = event.clientX - touchStart.x, dy = event.clientY - touchStart.y;
      touchStart = null;
      if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.5) void select(requested + (dx < 0 ? 1 : -1));
    });
    media.addEventListener('pointercancel', () => { touchStart = null; });
    const stopTransient = (): void => {
      ++requestId; cancelLoad?.(); requested = current; busy = false;
      clearTimer(); finishMotion(); media.removeAttribute('aria-busy');
      if (status.dataset.state !== 'error') say('');
      touchStart = null;
    };
    document.addEventListener('visibilitychange', () => { if (document.hidden) stopTransient(); sync(); });
    window.addEventListener('pagehide', () => { suspended = true; stopTransient(); sync(); });
    window.addEventListener('pageshow', () => { suspended = false; hovered = false; focusPaused = root.contains(document.activeElement); sync(); });
    const onPreference = (): void => { if (reduced.matches) finishMotion(); sync(); };
    if (reduced.addEventListener) reduced.addEventListener('change', onPreference);
    else reduced.addListener?.(onPreference);
    if ('IntersectionObserver' in window) {
      new IntersectionObserver((entries) => {
        const entry = entries[0];
        visible = Boolean(entry && entry.isIntersecting && entry.intersectionRatio >= 0.25);
        root.toggleAttribute('data-away', !entry?.isIntersecting);
        if (!visible) finishMotion();
        sync();
      }, { threshold: [0, 0.25] }).observe(media);
    } // 无 Observer：键盘与滑动仍可用，自动轮换安全保持暂停。
    const firstImage = slides[0]?.img;
    if (firstImage) {
      const firstFailed = (): void => {
        slides[0]?.el.classList.add('image-unavailable');
        if (current === 0) {
          userPaused = true;
          say('首张图片加载失败，可使用方向键或左右滑动切换，或前往校园画册。', true);
          sync();
        }
      };
      firstImage.addEventListener('error', firstFailed, { once: true });
      if (firstImage.complete && !firstImage.naturalWidth) firstFailed();
    }
    updateCurrent(0); tidySlides();
    if (dots) dots.hidden = false;
    sync();
    controllers.push({
      root,
      current: () => current,
      select: (index, manual = true) => select(index, manual),
      setPointerOver: (over: boolean) => { hovered = over; sync(); }
    });
  });
  return controllers;
}

if (typeof document !== 'undefined' && typeof window !== 'undefined' && document.querySelectorAll('[data-carousel]').length > 0) {
  initCarousels();
}
