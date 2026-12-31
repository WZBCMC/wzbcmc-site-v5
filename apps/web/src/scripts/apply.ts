/**
 * 校外申请表（仅在 integrated 构建且两个申请开关都打开时激活）。约定和重试规则见 lib/application.ts。
 *
 * 没等到明确答复时（超时、429、503），凭证留在内存里：内容没改就再交，用的还是同一份，后端不会重复登记。
 * 改过内容才换新凭证。凭证从不写进存储；成功后私密链接只显示这一次。
 */
import { countOf, prepare, privateLink, problems, REASON_MAX, submitApplication, tidy, type Attempt, type Field } from '../lib/application';
import { bindCopy } from './copy';

export function initApply(root: ParentNode = document): void {
  const form = root.querySelector<HTMLFormElement>('[data-apply-form][data-apply-enabled="true"]'), done = root.querySelector<HTMLElement>('[data-apply-done]');
  if (!form || !done) return;
  const fields = ['displayName', 'email', 'reason'] as const satisfies readonly Field[];
  const box = (name: Field): HTMLInputElement | HTMLTextAreaElement => form.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`)!;
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!, status = form.querySelector<HTMLElement>('[data-apply-status]')!, count = form.querySelector<HTMLElement>('[data-apply-count]')!;
  const idle = submit.textContent ?? '';
  let busy = false, saved = false, link = '', held: { readonly draft: string; readonly attempt: Attempt } | null = null;

  const say = (text: string, kind: 'error' | 'pending'): void => { status.hidden = false; status.dataset.inviteState = kind; status.textContent = text; };
  const mark = (name: Field, text = ''): void => {
    const note = form.querySelector<HTMLElement>(`[data-apply-error="${name}"]`)!;
    note.textContent = text; note.hidden = !text;
    if (text) box(name).setAttribute('aria-invalid', 'true'); else box(name).removeAttribute('aria-invalid');
  };
  const read = () => tidy({ displayName: box('displayName').value, email: box('email').value, reason: box('reason').value });
  const tally = (): void => { const used = countOf(read().reason); count.textContent = `${used} / ${REASON_MAX}`; count.toggleAttribute('data-over', used > REASON_MAX); };
  fields.forEach((name) => box(name).addEventListener('input', () => { if (box(name).hasAttribute('aria-invalid')) mark(name, problems(read())[name]); if (name === 'reason') tally(); }));
  tally(); // 浏览器后退回来时，框里可能已经有字

  /** 被限流：按钮上倒着数，到点才能再交 */
  const hold = (seconds: number): void => {
    const until = Date.now() + seconds * 1000, tick = (): void => {
      const left = Math.ceil((until - Date.now()) / 1000);
      submit.disabled = left > 0;
      submit.textContent = left > 0 ? `${left > 90 ? `${Math.ceil(left / 60)} 分钟` : `${left} 秒`}后可以再提交` : idle;
      if (left > 0) setTimeout(tick, 1000);
    };
    tick();
  };

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (busy || submit.disabled) return;
    const draft = read(), wrong = problems(draft), first = fields.find((name) => wrong[name]);
    fields.forEach((name) => mark(name, wrong[name]));
    if (first) { status.hidden = true; box(first).focus(); return; }
    if (!window.isSecureContext || !crypto.subtle) { say('当前打开方式不能安全提交。请改用 https 开头的官网地址再试。', 'error'); return; }
    void (async () => {
      busy = true; submit.disabled = true; submit.textContent = '正在提交…';
      say('正在提交，请不要关闭页面…', 'pending');
      let wait = 0;
      try {
        const same = JSON.stringify(draft);
        if (held?.draft !== same) held = { draft: same, attempt: await prepare(draft) };
        const { attempt } = held, answer = await submitApplication(attempt);
        if (answer.ok === true) { link = privateLink(location.origin, attempt.token); held = null; finish(answer.ref); return; }
        if (!answer.keep) held = null;
        wait = answer.wait;
        say(`${answer.message}${answer.keep ? '已填写的内容仍保留，未作改动再次提交不会重复登记。' : ''}`, 'error');
      } catch { say('当前浏览器无法完成提交，请更换浏览器后重试。', 'error'); }
      finally { busy = false; hold(wait); }
    })();
  });

  const finish = (ref: string): void => {
    done.querySelector('[data-apply-ref]')!.textContent = ref;
    done.querySelector('[data-apply-link]')!.textContent = link;
    done.querySelector<HTMLAnchorElement>('[data-apply-open]')!.href = link;
    form.reset(); form.hidden = true; done.hidden = false;
    done.focus({ preventScroll: true }); done.scrollIntoView({ block: 'center' });
  };
  bindCopy(done.querySelector('[data-apply-copy]'), done.querySelector('[data-apply-copied]'), () => link, { ok: '已复制。请粘贴到备忘录或发给自己保存。', fail: '没有复制成功，请长按或选中上面的链接手动复制。' }, () => { saved = true; });
  done.querySelector('[data-apply-link]')?.addEventListener('copy', () => { saved = true; });
  // 还没存下链接就要离开（或者正在等回应），让浏览器先问一句
  window.addEventListener('beforeunload', (event) => { if (busy || (link && !saved)) event.preventDefault(); });
}

initApply();
