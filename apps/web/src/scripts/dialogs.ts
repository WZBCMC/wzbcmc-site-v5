/** 022: progressive enhancement; real links remain usable without native dialog/JS. */
export function initDialogs(): void {
  document.querySelectorAll<HTMLDialogElement>('dialog.service-dialog').forEach((dialog) => {
    let opener: HTMLElement | null = null;
    const restoreFocus = (): void => {
      const target = opener?.getClientRects().length ? opener : document.querySelector<HTMLElement>('.menu-button');
      target?.focus({ preventScroll: true });
    };
    document.querySelectorAll<HTMLElement>(`[data-dialog-open="${dialog.id}"]`).forEach((trigger) => {
      trigger.addEventListener('click', (event) => {
        if (event instanceof MouseEvent && (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0)) return;
        if (typeof dialog.showModal !== 'function') return;
        try { dialog.showModal(); } catch { return; }
        event.preventDefault(); opener = trigger; dialog.scrollTop = 0;
        dialog.querySelector<HTMLElement>('[data-dialog-close]')?.focus();
      });
    });
    dialog.querySelector('[data-dialog-close]')?.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', restoreFocus);
    dialog.addEventListener('click', (event) => {
      // 去本页另一处的链接：收起窗口，跳转照常
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href*="#"]') : null;
      if (link && link.pathname === location.pathname) { dialog.close(); return; }
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
    });
  });
}
