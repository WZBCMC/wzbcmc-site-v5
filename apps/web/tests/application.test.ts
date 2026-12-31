import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { APPLY_URL, newCredentials, parseReceipt, prepare, privateLink, problems, receiptBoot, RECEIPT_URL, receiptTokenHash, RETRIES, startedAt, submitApplication, tidy, timeLeft, trustedRegister, type Draft } from '../src/lib/application';
import { initApply } from '../src/scripts/apply';
import { GAP, initReceipt } from '../src/scripts/receipt';

const source = (path: string): string => readFileSync(resolve(process.cwd(), 'src', path), 'utf8');
const SKIN = 'https://skin.wzbcmc.cn/', TOKEN = 'ab'.repeat(32), KEY = 'cd'.repeat(16), REF = '0123456789abcdef', CODE = 'f0'.repeat(16);
const json = (data: unknown, status = 200, headers: Record<string, string> = {}): Response => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers } });
type Call = readonly [url: string, init: RequestInit];
const wire = (...answers: (Response | Error)[]) => {
  const fake = vi.fn((..._call: Call) => { const next = answers.shift(); return next instanceof Error ? Promise.reject(next) : next ? Promise.resolve(next) : Promise.reject(new Error('没有准备更多回答')); });
  vi.stubGlobal('fetch', fake); return fake;
};
const draft = (more: Partial<Draft> = {}): Draft => ({ displayName: '访客', email: '', reason: '想一起造房子', ...more });
const go = (url: string): void => { (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url); };
const flush = async (): Promise<void> => { for (let i = 0; i < 12; i += 1) await vi.advanceTimersByTimeAsync(0); };

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); document.body.innerHTML = ''; Reflect.deleteProperty(window, 'takeReceipt'); });

describe('凭证和摘要', () => {
  it('摘要算的是 64 个字符的文本，不是它代表的 32 个字节', async () => {
    // 固定的已知答案，三处分别算：这里写死的、Node 对文本算的、被测函数
    const text = createHash('sha256').update('a'.repeat(64), 'utf8').digest('hex'), bytes = createHash('sha256').update(Buffer.from('a'.repeat(64), 'hex')).digest('hex');
    expect(text).toBe('ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb');
    expect(await receiptTokenHash('a'.repeat(64))).toBe(text);
    expect(await receiptTokenHash('a'.repeat(64))).not.toBe(bytes);
  });
  it('凭证 32 字节、幂等键 16 字节，都是小写十六进制，每次都不同', () => {
    const random = vi.spyOn(crypto, 'getRandomValues'), one = newCredentials(), two = newCredentials();
    expect(one.token).toMatch(/^[0-9a-f]{64}$/); expect(one.key).toMatch(/^[0-9a-f]{32}$/);
    expect(random.mock.calls.map(([array]) => (array as Uint8Array).byteLength)).toEqual([32, 16, 32, 16]);
    expect(new Set([one.token, two.token]).size).toBe(2); expect(one.token.startsWith(one.key)).toBe(false);
  });
  it('请求体只有约定的几个字段，凭证本身不在里面；没填邮箱就不带', async () => {
    const plain = await prepare(draft(), { token: TOKEN, key: KEY }), full = await prepare(draft({ email: 'a@b.cn' }), { token: TOKEN, key: KEY });
    expect(Object.keys(JSON.parse(plain.body) as object)).toEqual(['displayName', 'reason', 'receiptTokenHash']);
    expect(Object.keys(JSON.parse(full.body) as object).sort()).toEqual(['displayName', 'email', 'reason', 'receiptTokenHash']);
    expect((JSON.parse(plain.body) as { receiptTokenHash: string }).receiptTokenHash).toBe(createHash('sha256').update(TOKEN).digest('hex'));
    expect(full.body).not.toContain(TOKEN); expect(full.body).not.toContain(KEY);
    expect(privateLink('https://www.wzbcmc.cn', TOKEN)).toBe(`https://www.wzbcmc.cn/invite-result#${TOKEN}`);
  });
  it('最长的一份也不超过后端 4096 字节的上限', async () => {
    const { body } = await prepare(draft({ displayName: '😀'.repeat(40), email: `${'a'.repeat(64)}@${'b'.repeat(60)}.${'c'.repeat(60)}.${'d'.repeat(60)}.cn`, reason: '😀'.repeat(500) }));
    expect(new TextEncoder().encode(body).length).toBeLessThanOrEqual(4096);
  });
});

describe('填写检查和后端一致', () => {
  it('换行统一成 \\n，首尾空白去掉', () => { expect(tidy(draft({ displayName: ' 访客 ', reason: '\r\n一\r\n二\r三\n四 \n' }))).toEqual(draft({ reason: '一\n二\n三\n四' })); });
  it('说明 1 到 500 字，按字算，一个表情算一个字；可以换行', () => {
    for (const reason of ['一', '字'.repeat(500), '😀'.repeat(500), '一\n二']) expect(problems(draft({ reason })), reason.slice(0, 4)).toEqual({});
    expect(problems(draft({ reason: '' })).reason).toBeTruthy(); expect(problems(draft({ reason: '字'.repeat(503) })).reason).toContain('超出 3 字');
  });
  it.each(['\0', '\t', '\x07', '\x7f', '\x85', '\x9f'])('控制字符 %j 都拦下；称呼里连换行也不行', (char) => {
    expect(problems(draft({ reason: `一${char}二` })).reason).toBeTruthy(); expect(problems(draft({ displayName: `一${char}二` })).displayName).toBeTruthy(); expect(problems(draft({ displayName: '一\n二' })).displayName).toBeTruthy();
  });
  it('称呼最多 40 字；邮箱可以空着，填了就要像个邮箱', () => {
    expect(problems(draft({ displayName: '😀'.repeat(40) }))).toEqual({}); expect(problems(draft({ displayName: '字'.repeat(41) })).displayName).toBeTruthy();
    for (const email of ['', 'a@b.cn', 'first.last+tag@mail.example.com']) expect(problems(draft({ email })), email).toEqual({});
    for (const email of ['a', 'a@b', 'a b@c.cn', '.a@b.cn', 'a..b@c.cn', 'a@-b.cn', `${'a'.repeat(65)}@b.cn`, '中@b.cn', 'a@b.cn\n']) expect(problems(draft({ email })).email, email).toBeTruthy();
  });
});

describe('提交和重试', () => {
  const attempt = { token: TOKEN, key: KEY, body: '{"x":1}' }, pause = vi.fn(async (_seconds: number) => undefined);
  beforeEach(() => { pause.mockClear(); });
  it('成功：一次就好，请求头带幂等键，正文原样；不带 Cookie，也不改 mode', async () => {
    const fake = wire(json({ ref: REF }));
    expect(await submitApplication(attempt, pause)).toEqual({ ok: true, ref: REF });
    const [url, init] = fake.mock.calls[0]!;
    expect(url).toBe(APPLY_URL); expect(init.method).toBe('POST'); expect(init.body).toBe(attempt.body); expect(init.credentials).toBe('omit'); expect(init.cache).toBe('no-store');
    expect(init.headers).toEqual({ 'content-type': 'application/json', 'idempotency-key': KEY });
    expect(init).not.toHaveProperty('mode'); // same-origin 模式在 no-referrer 页面上会把 Origin 变成 null，后端返回 403
  });
  it.each([['断网', new Error('x')], ['503', json({ message: '暂不可用' }, 503)], ['短限流', json({}, 429, { 'retry-after': '9' })]])('%s：补一次，键和正文一个字不变', async (_name, first) => {
    const fake = wire(first, json({ ref: REF }));
    expect((await submitApplication(attempt, pause)).ok).toBe(true);
    expect(fake).toHaveBeenCalledTimes(2); expect(fake.mock.calls[1]).toEqual([fake.mock.calls[0]![0], { ...fake.mock.calls[0]![1], signal: expect.anything() as AbortSignal }]);
    expect(pause.mock.calls[0]![0]).toBeGreaterThanOrEqual(_name === '短限流' ? 9 : 2);
  });
  it('一直失败也只试两次，不会刷爆 10 分钟 3 次的限流；凭证留着', async () => {
    const fake = wire(...Array.from({ length: 6 }, () => json({ message: '校外申请服务暂时不可用，请稍后重试。' }, 503)));
    expect(await submitApplication(attempt, pause)).toMatchObject({ ok: false, status: 503, keep: true, message: '校外申请服务暂时不可用，请稍后重试。' });
    expect(RETRIES).toBe(1); expect(fake).toHaveBeenCalledTimes(1 + RETRIES);
  });
  it('要等很久的限流不自动重试，把秒数交给页面', async () => {
    const fake = wire(json({ message: '请求过于频繁，请稍后再试。' }, 429, { 'retry-after': '540' }));
    expect(await submitApplication(attempt, pause)).toMatchObject({ ok: false, keep: true, wait: 540 }); expect(fake).toHaveBeenCalledTimes(1);
  });
  it.each([400, 403, 409, 413])('%i：不重试，也不再沿用这份凭证', async (status) => {
    const fake = wire(json({ message: '不行' }, status)); expect(await submitApplication(attempt, pause)).toMatchObject({ ok: false, keep: false, message: '不行' }); expect(fake).toHaveBeenCalledTimes(1);
  });
  it.each([{}, { ref: 'XYZ' }, { ref: `${REF}0` }, null])('200 但编号不对（%j）：不当成功', async (data) => { wire(json(data), json(data)); expect((await submitApplication(attempt, pause)).ok).toBe(false); });
});

describe('回执', () => {
  const read = (data: Record<string, unknown> | null) => parseReceipt(data, SKIN, 'www.wzbcmc.cn'), at = 1_800_000_000;
  it('秒换成毫秒；五种状态都认，别的一律不认', () => {
    expect(read({ status: 'pending', expiresAt: at })).toEqual({ state: 'pending', expires: at * 1000 });
    expect(read({ status: 'approved', expiresAt: at, invite_code: CODE, registerUrl: `${SKIN}register` })).toEqual({ state: 'approved', expires: at * 1000, code: CODE, register: `${SKIN}register` });
    expect(read({ status: 'rejected', expiresAt: at, publicReason: '<b>x</b>' })?.reason).toBe('<b>x</b>');
    for (const state of ['used', 'expired']) expect(read({ status: state, expiresAt: at })?.state).toBe(state);
    for (const bad of [null, {}, { status: 'other', expiresAt: at }, { status: 'pending' }, { status: 'pending', expiresAt: '1' }, { status: 'approved', expiresAt: at, invite_code: 'x' }, { status: 'rejected', expiresAt: at }]) expect(read(bad), JSON.stringify(bad)).toBeNull();
  });
  it('注册链接只认官方皮肤站的 https 注册页', () => {
    const ok = (url: unknown, host = 'www.wzbcmc.cn') => trustedRegister(url, SKIN, host);
    expect(ok('https://skin.wzbcmc.cn/register')).toBe('https://skin.wzbcmc.cn/register');
    for (const url of ['http://skin.wzbcmc.cn/register', 'https://skin.wzbcmc.cn.evil.cn/register', 'https://evil.cn/register', 'https://a@skin.wzbcmc.cn/register', 'https://skin.wzbcmc.cn:8443/register', 'https://skin.wzbcmc.cn/register?next=//evil.cn', 'https://skin.wzbcmc.cn/register#x', 'https://skin.wzbcmc.cn/other', 'javascript:alert(1)', '/register', '', null, 7]) expect(ok(url), String(url)).toBeUndefined();
    // 本机联调：两边都在回环地址上才放行
    expect(ok('http://127.0.0.1:8080/register')).toBeUndefined(); expect(ok('http://127.0.0.1:8080/register', '127.0.0.1')).toBe('http://127.0.0.1:8080/register'); expect(ok('http://evil.cn/register', '127.0.0.1')).toBeUndefined();
  });
  it('剩余时间和倒推的提交时间', () => {
    expect([0, 59_000, 60_000, 3_600_000, 47.5 * 3_600_000, 7 * 86_400_000].map(timeLeft)).toEqual(['不到 1 分钟', '不到 1 分钟', '1 分钟', '1 小时', '1 天 23 小时', '7 天']);
    expect(startedAt({ state: 'pending', expires: 7 * 86_400_000 })).toBe(0); expect(startedAt({ state: 'approved', expires: 2 * 86_400_000 })).toBe(0);
  });
});

/** 从页面源码取出真实的结构，去掉 Astro 的表达式，这样改了页面忘改脚本会在这里露出来 */
const markup = (file: string, from: string, to: string): string => { const text = source(file), start = text.indexOf(from); return text.slice(start, text.indexOf(to, start)).replace(/<SkyPhoto[^>]*\/>/g, '').replace(/\{inviteApplicationEnabled && (<div[\s\S]*<\/div>)\}/, '$1').replace(/=\{[^}]*\}/g, '=""').replace(/\{[^{}]*\}/g, ''); };

describe('申请表', () => {
  const setup = () => {
    vi.useFakeTimers(); go('https://www.wzbcmc.cn/invite.html'); vi.stubGlobal('isSecureContext', true);
    document.body.innerHTML = markup('pages/invite.astro', '<section class="detail-card" id="apply">', '</section>');
    const form = document.querySelector<HTMLFormElement>('[data-apply-form]')!; form.dataset.applyEnabled = 'true';
    document.querySelectorAll<HTMLFieldSetElement>('fieldset,button').forEach((el) => { el.disabled = false; });
    document.querySelector<HTMLElement>('[data-apply-done]')!.scrollIntoView = () => undefined;
    initApply();
    const fill = (name: string, value: string): void => { const el = form.querySelector<HTMLInputElement>(`[name="${name}"]`)!; el.value = value; el.dispatchEvent(new Event('input')); };
    const send = async (): Promise<void> => { form.dispatchEvent(new Event('submit', { cancelable: true })); vi.useRealTimers(); await new Promise((done) => { setTimeout(done, 30); }); };
    return { form, fill, send, submit: form.querySelector<HTMLButtonElement>('[type="submit"]')!, status: form.querySelector<HTMLElement>('[data-apply-status]')!, done: document.querySelector<HTMLElement>('[data-apply-done]')! };
  };
  it('没填就指出哪一栏，不发请求；字数跟着变', async () => {
    const fake = wire(), { form, fill, send } = setup();
    fill('reason', '😀'.repeat(501)); expect(form.querySelector('[data-apply-count]')!.textContent).toBe('501 / 500'); expect(form.querySelector('[data-apply-count]')!.hasAttribute('data-over')).toBe(true);
    await send(); expect(fake).not.toHaveBeenCalled();
    const error = (name: string) => form.querySelector<HTMLElement>(`[data-apply-error="${name}"]`)!;
    expect([error('displayName').hidden, error('email').hidden, error('reason').hidden]).toEqual([false, true, false]); expect(form.querySelector('[name="displayName"]')!.getAttribute('aria-invalid')).toBe('true');
    fill('displayName', '访客'); expect(error('displayName').hidden).toBe(true);
  });
  it('成功后给出编号和私密链接：链接里的凭证和交上去的摘要对得上，存储里什么也没留', async () => {
    const fake = wire(json({ ref: REF })), put = vi.spyOn(Storage.prototype, 'setItem'), { form, fill, send, done } = setup();
    fill('displayName', '访客'); fill('reason', '一\r\n二'); await send();
    expect([form.hidden, done.hidden]).toEqual([true, false]);
    const link = done.querySelector('[data-apply-link]')!.textContent!, token = link.split('#')[1]!, sent = JSON.parse(fake.mock.calls[0]![1].body as string) as Record<string, string>;
    expect(link).toMatch(/^https:\/\/www\.wzbcmc\.cn\/invite-result#[0-9a-f]{64}$/); expect(done.querySelector('a')!.getAttribute('href')).toBe(link); expect(done.querySelector('[data-apply-ref]')!.textContent).toBe(REF);
    expect(sent.receiptTokenHash).toBe(createHash('sha256').update(token).digest('hex')); expect(sent.reason).toBe('一\n二');
    expect(JSON.stringify(fake.mock.calls)).not.toContain(token); expect(put).not.toHaveBeenCalled(); expect(form.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe('');
    const leave = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(leave); expect(leave.defaultPrevented).toBe(true); // 还没保存
  });
  it('被限流：按钮倒数；内容没改再交，用的还是同一份凭证，改了才换新的', async () => {
    const busy = () => json({ message: '请求过于频繁，请稍后再试。' }, 429, { 'retry-after': '300' }), fake = wire(busy(), busy(), busy()), { fill, send, submit, status } = setup();
    fill('displayName', '访客'); fill('reason', '一'); await send();
    expect(submit.disabled).toBe(true); expect(submit.textContent).toBe('5 分钟后可以再提交'); expect(status.textContent).toContain('不会重复登记');
    submit.disabled = false; await send(); submit.disabled = false; fill('reason', '二'); await send();
    const sent = fake.mock.calls.map(([, init]) => [init.body, (init.headers as Record<string, string>)['idempotency-key']]);
    expect(sent[1]).toEqual(sent[0]); expect(sent[2]![1]).not.toBe(sent[0]![1]);
  });
});

describe('结果页', () => {
  const at = Math.floor(Date.now() / 1000) + 86_400 * 3;
  const setup = async (hash: string, ...answers: (Response | Error)[]) => {
    vi.useFakeTimers(); go(`https://www.wzbcmc.cn/invite-result?from=qq${hash}`);
    const fake = wire(...answers);
    document.body.innerHTML = markup('pages/invite-result.astro', '<div class="glass receipt-card"', '<span class="nav-turn"');
    const card = document.querySelector<HTMLElement>('[data-receipt]')!; card.dataset.receiptEnabled = 'true';
    new Function('window', receiptBoot())(window); // <head> 里的那一段
    expect(location.href).toBe(`https://www.wzbcmc.cn/invite-result${hash ? '' : '?from=qq'}`); // 页面脚本还没跑，地址栏已经干净
    initReceipt(); await flush();
    const shown = () => [...card.querySelectorAll<HTMLElement>('[data-view-of]')].filter((el) => !el.hidden).map((el) => el.dataset.viewOf), text = () => card.querySelector<HTMLElement>(`[data-view-of="${card.dataset.view}"]`)!.textContent!.replace(/\s+/g, ' ');
    return { fake, card, shown, text, refresh: card.querySelector<HTMLButtonElement>('[data-receipt-refresh]')! };
  };
  it('凭证只出现在 POST 正文里：不进网址、网页、存储和控制台；入口用一次就没了', async () => {
    const put = vi.spyOn(Storage.prototype, 'setItem'), logs = (['log', 'warn', 'error', 'info'] as const).map((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
    const { fake, shown } = await setup(`#${TOKEN}`, json({ status: 'pending', expiresAt: at }));
    expect(fake.mock.calls).toHaveLength(1); const [url, init] = fake.mock.calls[0]!;
    expect(url).toBe(RECEIPT_URL); expect(init.body).toBe(JSON.stringify({ token: TOKEN })); expect(JSON.stringify(init.headers)).not.toContain(TOKEN);
    expect(shown()).toEqual(['pending']); expect(document.documentElement.outerHTML).not.toContain(TOKEN); expect(location.href).not.toContain('#'); expect('takeReceipt' in window).toBe(false);
    expect(put).not.toHaveBeenCalled(); for (const log of logs) expect(log).not.toHaveBeenCalled();
  });
  it('通过：显示邀请码、期限和注册按钮', async () => {
    const { card, shown, text } = await setup(`#${TOKEN}`, json({ status: 'approved', expiresAt: at, invite_code: CODE, registerUrl: `${SKIN}register` }));
    expect(shown()).toEqual(['approved']); expect(text()).toContain(CODE); expect(text()).toMatch(/[23] 天/);
    const link = card.querySelector<HTMLAnchorElement>('[data-receipt-register]')!; expect([link.hidden, link.getAttribute('href')]).toEqual([false, `${SKIN}register`]);
  });
  it('注册链接来路不对：不给按钮，说明原因，邀请码照样能看', async () => {
    const { card, text } = await setup(`#${TOKEN}`, json({ status: 'approved', expiresAt: at, invite_code: CODE, registerUrl: 'https://evil.cn/register' }));
    const link = card.querySelector<HTMLAnchorElement>('[data-receipt-register]')!; expect([link.hidden, link.hasAttribute('href')]).toEqual([true, false]); expect(card.querySelector<HTMLElement>('[data-receipt-noregister]')!.hidden).toBe(false); expect(text()).toContain(CODE);
  });
  it('未通过的原因按纯文字显示，不会变成标签', async () => {
    const reason = '<img src=x onerror=alert(1)>\n<script>alert(2)</script>', { card } = await setup(`#${TOKEN}`, json({ status: 'rejected', expiresAt: at, publicReason: reason })), box = card.querySelector('[data-receipt-reason]')!;
    expect(box.textContent).toBe(reason); expect(box.childElementCount).toBe(0); expect(card.querySelector('img,script')).toBeNull();
  });
  it.each([['used', json({ status: 'used', expiresAt: at })], ['expired', json({ status: 'expired', expiresAt: 1 })], ['unknown', json({ message: '未找到该私链。' }, 404)], ['trouble', json({ message: '校外申请服务暂未开放。' }, 503)], ['trouble', new Error('断网')], ['trouble', json({ status: '?' })]])('%s', async (view, answer) => { expect((await setup(`#${TOKEN}`, answer)).shown()).toEqual([view]); });
  it.each([['', 'missing'], ['#abc', 'broken'], [`#${TOKEN.toUpperCase()}`, 'broken'], [`#${TOKEN}0`, 'broken']])('网址里是 %j：不发请求，给出去处', async (hash, view) => {
    const { fake, card, shown } = await setup(hash); expect(shown()).toEqual([view]); expect(fake).not.toHaveBeenCalled(); expect(card.querySelector<HTMLElement>('[data-receipt-tools]')!.hidden).toBe(true);
  });
  it('刷新之间有间隔，不会自己反复查；核销以后邀请码马上撤下', async () => {
    const { fake, card, shown, refresh } = await setup(`#${TOKEN}`, json({ status: 'approved', expiresAt: at, invite_code: CODE, registerUrl: `${SKIN}register` }), json({ status: 'used', expiresAt: at }));
    expect(refresh.disabled).toBe(true); refresh.click(); await vi.advanceTimersByTimeAsync(GAP * 1000); expect(fake).toHaveBeenCalledTimes(1);
    expect(60 / GAP).toBeLessThan(12); // 一分钟最多 12 次
    refresh.click(); await flush(); expect(fake).toHaveBeenCalledTimes(2); expect(shown()).toEqual(['used']); expect(card.textContent).not.toContain(CODE);
    await vi.advanceTimersByTimeAsync(600_000); expect(fake).toHaveBeenCalledTimes(2);
  });
  it('刷新被限流：保留上次的结果，按 Retry-After 等', async () => {
    const { card, shown, refresh } = await setup(`#${TOKEN}`, json({ status: 'pending', expiresAt: at }), json({ message: '请求过于频繁，请稍后再试。' }, 429, { 'retry-after': '40' }));
    await vi.advanceTimersByTimeAsync(GAP * 1000); refresh.click(); await flush();
    expect(shown()).toEqual(['pending']); expect(card.querySelector('[data-receipt-note]')!.textContent).toContain('上一次'); expect(refresh.textContent).toBe('40 秒后可以刷新');
  });
  it('剩余时间按服务器的时钟算，电脑时间不准也不会错', async () => {
    const now = Date.now(), { text } = await setup(`#${TOKEN}`, json({ status: 'pending', expiresAt: Math.floor(now / 1000) + 3600 }, 200, { date: new Date(now - 86_400_000).toUTCString() }));
    expect(text()).toMatch(/剩余时间1 天/);
  });
  it('同一个标签页里又粘贴一条：换成新的，地址栏再次清干净', async () => {
    const { fake } = await setup(`#${TOKEN}`, json({ status: 'pending', expiresAt: at }), json({ status: 'used', expiresAt: at })), other = '12'.repeat(32);
    location.hash = other; window.dispatchEvent(new Event('hashchange')); await flush();
    expect(fake.mock.calls.at(-1)![1].body).toBe(JSON.stringify({ token: other })); expect(location.href).not.toContain(other);
  });
});

it('没开放的构建：脚本不认这两块，结果页照样清地址栏但不查询', async () => {
  const fake = wire(); go(`https://www.wzbcmc.cn/invite-result#${TOKEN}`);
  document.body.innerHTML = '<div data-receipt data-receipt-enabled="false"></div><form data-apply-form data-apply-enabled="false"></form><div data-apply-done></div>';
  initReceipt(); initApply(); document.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true })); await Promise.resolve();
  expect(location.hash).toBe(''); expect(fake).not.toHaveBeenCalled();
});
