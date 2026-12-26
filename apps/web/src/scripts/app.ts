import { initDialogs } from './dialogs';

/**
 * 菜单、复制、服务入口弹窗；022复用原有菜单与复制保护。
 * 复制失败给可读反馈；弹窗可 Esc/点击外部关闭；无 jQuery、无库依赖。
 */
export function initApp(): void {
  const header = document.querySelector<HTMLElement>('.site-header');
  const menu = document.querySelector<HTMLButtonElement>('.menu-button');
  const nav = document.querySelector<HTMLElement>('.navigation');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let menuExit: Animation | null = null;

  const closeMenu = (immediate = false): void => {
    menuExit?.cancel(); menuExit = null;
    const wasOpen = nav?.classList.contains('is-open') ?? false;
    menu?.setAttribute('aria-expanded', 'false');
    if (menu) menu.textContent = '菜单 ＋';
    const finish = (): void => {
      if (menu?.getAttribute('aria-expanded') !== 'true') nav?.classList.remove('is-open');
      if (nav) nav.inert = false;
    };
    if (!wasOpen || immediate || reducedMotion.matches || typeof nav?.animate !== 'function') { finish(); return; }
    nav.inert = true; // 关闭立即响应；不留下不可见的可聚焦链接。
    try {
      menuExit = nav.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-5px)' }], { duration: 120, easing: 'ease-in' });
      menuExit.finished.then(finish, () => {});
    } catch { finish(); }
  };

  menu?.addEventListener('click', () => {
    const open = menu.getAttribute('aria-expanded') !== 'true';
    if (!open) { closeMenu(); return; }
    menuExit?.cancel(); menuExit = null;
    if (nav) nav.inert = false;
    menu.setAttribute('aria-expanded', 'true');
    menu.textContent = '关闭 −';
    nav?.classList.add('is-open');
  });
  nav?.addEventListener('click', (event) => { if (event.target instanceof Element && event.target.closest('a')) closeMenu(); });

  // 「方块温商」和「服务器」的下拉：鼠标指着、键盘走到或点小箭头时展开；手机上在抽屉里直接列出，不用再点一层
  // 两个挨在一起，展开一个就马上收起另一个，不等那 160 毫秒，免得叠住
  let openGroup: ((on: boolean) => void) | null = null;
  document.querySelectorAll<HTMLElement>('[data-nav-group]').forEach((group) => {
    const toggle = group.querySelector<HTMLButtonElement>('.nav-more'), links = [...group.querySelectorAll<HTMLAnchorElement>('.nav-sub a')];
    if (!toggle || !links.length) return;
    let leaving: ReturnType<typeof setTimeout> | undefined;
    const open = (on: boolean): void => {
      clearTimeout(leaving);
      if (on && openGroup !== open) { openGroup?.(false); openGroup = open; } else if (!on && openGroup === open) openGroup = null;
      group.toggleAttribute('data-open', on); toggle.setAttribute('aria-expanded', String(on));
    };
    group.dataset.js = '';
    group.addEventListener('pointerenter', (event) => { if (event.pointerType === 'mouse') open(true); });
    group.addEventListener('pointerleave', (event) => { if (event.pointerType === 'mouse') { clearTimeout(leaving); leaving = setTimeout(() => open(false), 160); } });
    // 鼠标指着时已经展开了，点箭头不应该反而收起；键盘和触屏点一下开、再点一下关
    toggle.addEventListener('click', (event) => { if (event.detail === 0 || !matchMedia('(hover: hover)').matches) open(!('open' in group.dataset)); });
    group.addEventListener('focusin', (event) => { if (event.target !== toggle && event.target instanceof Element && event.target.matches(':focus-visible')) open(true); });
    group.addEventListener('focusout', (event) => { if (!(event.relatedTarget instanceof Node && group.contains(event.relatedTarget))) open(false); });
    group.addEventListener('keydown', (event) => {
      const at = links.indexOf(document.activeElement as HTMLAnchorElement);
      if (event.key === 'Escape' && 'open' in group.dataset) { event.stopPropagation(); toggle.focus(); open(false); return; }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      open(true);
      links[(at + (event.key === 'ArrowDown' ? 1 : -1) + links.length) % links.length]?.focus();
    });
    links.forEach((link) => link.addEventListener('click', () => open(false)));
    document.addEventListener('pointerdown', (event) => { if (!(event.target instanceof Node && group.contains(event.target))) open(false); });
  });
  document.addEventListener('click', (event) => { if (!(event.target instanceof Element) || !event.target.closest('.site-header')) closeMenu(); });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && nav?.classList.contains('is-open')) {
      closeMenu();
      menu?.focus();
    }
  });
  const desktop = matchMedia('(min-width: 861px)');
  const onLayoutChange = (): void => { if (desktop.matches) closeMenu(true); };
  if (desktop.addEventListener) desktop.addEventListener('change', onLayoutChange);
  else desktop.addListener?.(onLayoutChange);
  const stopMenuMotion = (): void => { if (reducedMotion.matches && menu?.getAttribute('aria-expanded') !== 'true') closeMenu(true); };
  reducedMotion.addEventListener?.('change', stopMenuMotion);

  // 滑过顶栏那条线时才变。哨兵一挂上就会先报一次现在在哪边，不用另外读 scrollY：刚改过样式就去读，浏览器得当场把整页排一遍
  if (header && !('IntersectionObserver' in window)) {
    const past = scrollY > 24; // 旧浏览器只在打开时看一眼
    header.classList.toggle('is-scrolled', past);
  } else if (header) {
    const sentinel = document.createElement('span');
    sentinel.setAttribute('aria-hidden', 'true');
    sentinel.style.cssText = 'position:absolute;top:24px;left:0;width:1px;height:1px;pointer-events:none';
    document.body.prepend(sentinel);
    const observer = new IntersectionObserver(([entry]) => {
      if (entry) header.classList.toggle('is-scrolled', entry.boundingClientRect.top < 0);
    });
    observer.observe(sentinel);
    // 首页的导航在大照片上是深色玻璃，照片快滑完时换成浅色底
    const edge = document.querySelector('[data-nav-turn]');
    if (edge) new IntersectionObserver(([entry]) => { if (entry) header.classList.toggle('is-past', entry.boundingClientRect.top < 60); }, { rootMargin: '-60px 0px 0px 0px' }).observe(edge);
  }

  const fallbackCopy = (value: string, button: HTMLElement): void => {
    const input = document.createElement('textarea');
    input.value = value;
    input.setAttribute('readonly', '');
    input.style.cssText = 'position:fixed;opacity:0;inset:0;pointer-events:none';
    (button.closest('dialog[open]') ?? document.body).appendChild(input);
    try {
      input.select();
      if (typeof document.execCommand !== 'function' || !document.execCommand('copy')) throw new Error('Clipboard unavailable');
    } finally { input.remove(); }
  };

  // 首页的反馈气泡显示几秒后收起；目录页的反馈一直留着
  const fading = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();
  const settleLater = (status: HTMLElement): void => {
    if (!('transient' in status.dataset)) return;
    clearTimeout(fading.get(status));
    fading.set(status, setTimeout(() => { status.textContent = ''; delete status.dataset.state; }, 4200));
  };
  document.querySelectorAll<HTMLButtonElement>('[data-copy]').forEach((button) => {
    let mark: ReturnType<typeof setTimeout> | undefined;
    button.addEventListener('click', () => {
      const status = document.getElementById(button.getAttribute('data-status') ?? '');
      const value = button.getAttribute('data-copy');
      if (!status || !value || button.disabled) return;
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
      const done = (): void => {
        button.disabled = false;
        button.removeAttribute('aria-busy');
        // 仅当降级复制把焦点移到了已移除的 textarea 时才恢复焦点。
        if (document.activeElement === document.body) button.focus({ preventScroll: true });
      };
      const write = (navigator.clipboard && window.isSecureContext)
        ? navigator.clipboard.writeText(value)
        : new Promise<void>((resolve, reject) => { try { fallbackCopy(value, button); resolve(); } catch (error) { reject(error as Error); } });
      write.then(() => {
        status.textContent = button.dataset.copySuccess ?? '已复制服务器地址';
        status.dataset.state = 'success';
        button.dataset.copied = '';
        clearTimeout(mark);
        mark = setTimeout(() => { delete button.dataset.copied; }, 2200);
      }).catch(() => {
        status.textContent = button.dataset.copyError ?? '复制未成功，请手动选择上方地址。';
        status.dataset.state = 'error';
      }).finally(() => { done(); settleLater(status); });
    });
  });

  // 手机上的次线路：点小箭头展开
  document.querySelectorAll<HTMLButtonElement>('[data-routes-more]').forEach((button) => button.addEventListener('click', () => {
    const on = button.getAttribute('aria-expanded') !== 'true';
    button.setAttribute('aria-expanded', String(on));
    document.getElementById(button.getAttribute('aria-controls') ?? '')?.toggleAttribute('data-open', on);
  }));

  // 首页状态条里点地址等同于点旁边的复制按钮；正在选字时不打扰。
  document.querySelectorAll<HTMLElement>('[data-copy-row]').forEach((row) => {
    const button = row.querySelector<HTMLButtonElement>('[data-copy]');
    row.classList.add('is-clickable');
    row.addEventListener('click', (event) => {
      if (!button || (event.target instanceof Element && event.target.closest('button'))) return;
      if (getSelection()?.isCollapsed !== false) button.click();
    });
  });

  initDialogs();
}

initApp();
