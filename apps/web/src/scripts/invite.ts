/**
 * 邀请码自助领取（仅在 integrated 构建且开通 inviteApi 时激活）。
 *
 * 与后端 /api/v1/invite-codes/claim 的约定：
 *   请求  POST {"name": string, "studentId": string}
 *   成功  {"invite_code": "<32位hex>", "message": string}
 *   失败  {"message": string}，HTTP 400/404/429/503
 *
 * 注意：服务端对「名单里没有」「已被领走」返回同一条文案（防枚举探测），
 * 前端不做额外区分；限流命中会返回 429 与单独文案。
 */

const form = document.querySelector<HTMLFormElement>('[data-invite-form][data-invite-enabled="true"]');

if (form) {
  const nameInput = form.querySelector<HTMLInputElement>('input[name="name"]');
  const idInput = form.querySelector<HTMLInputElement>('input[name="studentId"]');
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  const message = form.querySelector<HTMLElement>('[data-invite-message]');
  const codeBox = form.querySelector<HTMLElement>('[data-invite-code]');
  const result = form.querySelector<HTMLElement>('[data-invite-result]');

  let busy = false;
  let cooldownUntil = 0;

  const show = (text: string, kind: 'ok' | 'error' | 'pending', code?: string) => {
    if (result) {
      result.hidden = false;
      result.dataset.inviteState = kind;
    }
    if (message) message.textContent = text;
    if (codeBox) {
      codeBox.textContent = code ?? '';
      codeBox.hidden = !code;
    }
  };

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (busy) return;

    const now = Date.now();
    if (now < cooldownUntil) {
      show('操作过于频繁，请稍候再试。', 'error');
      return;
    }

    const name = nameInput?.value.trim() ?? '';
    const studentId = idInput?.value.trim() ?? '';
    if (!name) {
      show('请填写姓名。', 'error');
      nameInput?.focus();
      return;
    }
    if (!/^[0-9]{11}$/.test(studentId)) {
      show('请输入正确的 11 位学号。', 'error');
      idInput?.focus();
      return;
    }

    void (async () => {
      busy = true;
      if (submit) submit.disabled = true;
      show('正在查询，请稍候…', 'pending');

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10_000);
      try {
        const response = await fetch('/api/v1/invite-codes/claim', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name, studentId }),
          signal: controller.signal,
          credentials: 'omit',
        });
        const text = await response.text();
        let payload: { message?: unknown; invite_code?: unknown } | null = null;
        if (text.length <= 8192 && response.headers.get('content-type')?.includes('application/json')) {
          try {
            payload = JSON.parse(text) as typeof payload;
          } catch {
            payload = null;
          }
        }
        const reply = payload && typeof payload.message === 'string' ? payload.message : null;
        const code = payload && typeof payload.invite_code === 'string' ? payload.invite_code : undefined;
        if (reply) {
          show(reply, code ? 'ok' : 'error', code);
          if (!code && response.status === 429) cooldownUntil = Date.now() + 10_000;
        } else {
          show('查询失败，请稍后再试或联系管理员。', 'error');
        }
      } catch {
        show('查询失败，请稍后再试或联系管理员。', 'error');
      } finally {
        clearTimeout(timer);
        busy = false;
        if (submit) submit.disabled = false;
      }
    })();
  });
}
