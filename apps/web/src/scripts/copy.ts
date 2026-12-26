/** 复制按钮：内容在点的那一刻才现取，不写进网页的属性里。私密链接和邀请码用它，公开的服务器地址仍用 app.ts 的 data-copy */
export function bindCopy(button: HTMLButtonElement | null, status: HTMLElement | null, value: () => string, words: { readonly ok: string; readonly fail: string }, after?: () => void): void {
  let mark: ReturnType<typeof setTimeout> | undefined;
  button?.addEventListener('click', () => {
    const text = value(), done = (ok: boolean): void => {
      if (status) { status.textContent = ok ? words.ok : words.fail; status.dataset.state = ok ? 'success' : 'error'; }
      if (!ok) return;
      button.dataset.copied = ''; clearTimeout(mark); mark = setTimeout(() => { delete button.dataset.copied; }, 2200);
      after?.();
    };
    if (!text) return;
    if (!navigator.clipboard || !window.isSecureContext) { done(false); return; }
    navigator.clipboard.writeText(text).then(() => done(true), () => done(false));
  });
}
