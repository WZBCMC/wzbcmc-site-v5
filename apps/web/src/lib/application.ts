/**
 * 校外申请与私密链接：和同站 /api/v1/invite-applications 的约定都在这里，页面脚本只管显示。
 *
 * 凭证（token）由浏览器自己生成，提交时只交它的摘要；成功后拼成 /invite-result#凭证 给申请人保存。
 * # 后面的部分浏览器不会发给服务器。查询时凭证只放在 POST 的正文里，不进网址、存储、日志和提示文字。
 */
export const APPLY_URL = '/api/v1/invite-applications';
export const RECEIPT_URL = '/api/v1/invite-applications/receipt';
export const REASON_MAX = 500, NAME_MAX = 40;

const hex = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
/** 字数按字算，和后端的 mb_strlen 一致；.length 会把一个表情算成两个 */
export const countOf = (text: string): number => [...text].length;

export interface Credentials { readonly token: string; readonly key: string }
/** 两串各自独立的随机数：私密链接的凭证 32 字节，幂等键 16 字节 */
export const newCredentials = (): Credentials => ({ token: hex(crypto.getRandomValues(new Uint8Array(32))), key: hex(crypto.getRandomValues(new Uint8Array(16))) });
/** 摘要算的是凭证那 64 个字符本身，不是它代表的 32 个字节。算错了提交照样成功，但私密链接永远查不到 */
export const receiptTokenHash = async (token: string): Promise<string> => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))));

export interface Draft { readonly displayName: string; readonly email: string; readonly reason: string }
export type Field = keyof Draft;
/** 换行统一成 \n，去掉首尾空白，和后端做的一样 */
export const tidy = (draft: Draft): Draft => ({ displayName: draft.displayName.trim(), email: draft.email.trim(), reason: draft.reason.replace(/\r\n?/g, '\n').trim() });

const control = /\p{Cc}/u;
const mailbox = /^(?=.{1,64}@)[\w!#$%&'*+/=?^`{|}~-]+(?:\.[\w!#$%&'*+/=?^`{|}~-]+)*@(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i;
/** 传进来的要先 tidy 过。返回每一栏的问题，空对象就是可以提交 */
export function problems({ displayName, email, reason }: Draft): Partial<Record<Field, string>> {
  const found: Partial<Record<Field, string>> = {};
  if (!displayName) found.displayName = '请填写称呼。';
  else if (countOf(displayName) > NAME_MAX) found.displayName = `称呼最多 ${NAME_MAX} 个字。`;
  else if (control.test(displayName)) found.displayName = '称呼里有不能识别的字符，请重新输入。';
  if (email && (email.length > 254 || !mailbox.test(email))) found.email = '邮箱格式不正确；不填写可留空。';
  if (!reason) found.reason = '请填写申请说明。';
  else if (countOf(reason) > REASON_MAX) found.reason = `申请说明最多 ${REASON_MAX} 字，当前超出 ${countOf(reason) - REASON_MAX} 字。`;
  else if (control.test(reason.replaceAll('\n', ''))) found.reason = '说明里有制表符或不能识别的字符，请删掉后再提交。';
  return found;
}

/** 一次申请要发出去的全部内容。重试必须原样再发，后端才认得出是同一份 */
export interface Attempt extends Credentials { readonly body: string }
export async function prepare(draft: Draft, credentials = newCredentials()): Promise<Attempt> {
  const { displayName, email, reason } = draft, hash = await receiptTokenHash(credentials.token);
  return { ...credentials, body: JSON.stringify({ displayName, ...(email && { email }), reason, receiptTokenHash: hash }) };
}
export const privateLink = (origin: string, token: string): string => `${origin}/invite-result#${token}`;

type Json = Readonly<Record<string, unknown>>;
interface Answer { readonly status: number; readonly data: Json | null; /** Retry-After，秒 */ readonly wait: number; /** 服务器的时钟，毫秒；没给就用本机的 */ readonly now: number }
/** 发一次。超时、断网都算 status 0。不要写 mode: 'same-origin'：本页不带 Referer，那样 Origin 会变成 null，后端会拒绝 */
async function post(url: string, body: string, headers: Readonly<Record<string, string>> = {}): Promise<Answer> {
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body, signal: controller.signal, credentials: 'omit', cache: 'no-store', redirect: 'error' });
    const text = await response.text(), wait = Number(response.headers.get('retry-after')), now = Date.parse(response.headers.get('date') ?? '');
    let data: Json | null = null;
    if (text.length <= 8192 && response.headers.get('content-type')?.includes('application/json')) {
      try { const value: unknown = JSON.parse(text); if (value && typeof value === 'object' && !Array.isArray(value)) data = value as Json; } catch { /* 不是 JSON，按没有内容处理 */ }
    }
    return { status: response.status, data, wait: wait > 0 ? Math.ceil(wait) : response.status === 429 ? 60 : 0, now: Number.isFinite(now) ? now : Date.now() };
  } catch { return { status: 0, data: null, wait: 0, now: Date.now() }; }
  finally { clearTimeout(timer); }
}
const wordsOf = (data: Json | null): string | null => typeof data?.message === 'string' && data.message && data.message.length <= 120 ? data.message : null;

export type Submitted =
  | { readonly ok: true; readonly ref: string }
  /** keep：不确定后端收没收到，再交时要沿用同一份凭证；wait：至少等几秒 */
  | { readonly ok: false; readonly status: number; readonly message: string; readonly keep: boolean; readonly wait: number };
/** 同一联系方式 10 分钟只能交 3 次，失败的也算。自动只补一次，留一次给申请人自己点 */
export const RETRIES = 1;
/** 要等得比这更久就不自动重试，直接告诉申请人几点再来 */
const PATIENCE = 15;
export async function submitApplication(attempt: Attempt, pause = (seconds: number): Promise<void> => new Promise((done) => { setTimeout(done, seconds * 1000); })): Promise<Submitted> {
  for (let tries = 0; ; tries += 1) {
    const { status, data, wait } = await post(APPLY_URL, attempt.body, { 'idempotency-key': attempt.key });
    if (status === 200 && typeof data?.ref === 'string' && /^[0-9a-f]{16}$/.test(data.ref)) return { ok: true, ref: data.ref };
    const keep = status === 0 || status === 200 || status === 429 || status >= 500;
    if (keep && tries < RETRIES && wait <= PATIENCE) { await pause(Math.max(wait, 2) + Math.random()); continue; }
    const message = status === 0 || status === 200 ? '请求超时未收到响应，申请可能已提交成功。' : wordsOf(data) ?? (status === 429 ? '提交过于频繁，请稍后再试。' : keep ? '申请服务暂时不可用。' : '申请未能提交，请核对填写内容后再试。');
    return { ok: false, status, message, keep, wait };
  }
}

export const receiptStates = ['pending', 'approved', 'rejected', 'used', 'expired'] as const;
export type ReceiptState = (typeof receiptStates)[number];
export interface Receipt { readonly state: ReceiptState; /** 毫秒 */ readonly expires: number; readonly code?: string; readonly register?: string; readonly reason?: string }
export type Looked =
  | { readonly ok: true; readonly receipt: Receipt; /** 服务器时钟减本机时钟，毫秒 */ readonly drift: number }
  | { readonly ok: false; readonly missing: boolean; readonly message: string; readonly wait: number };

export const isToken = (value: string): boolean => /^[0-9a-f]{64}$/.test(value);
/** 注册链接只认官方皮肤站的 https 注册页。本机联调时，网页自己也在 127.0.0.1 上才放行回环地址 */
export function trustedRegister(value: unknown, skinSite: string, pageHost: string): string | undefined {
  if (typeof value !== 'string' || !URL.canParse(value)) return undefined;
  const url = new URL(value), official = url.protocol === 'https:' && url.origin === new URL(skinSite).origin;
  const local = url.protocol === 'http:' && url.hostname === '127.0.0.1' && pageHost === '127.0.0.1';
  return (official || local) && url.pathname === '/register' && !url.search && !url.hash && !url.username && !url.password ? url.href : undefined;
}
/** 回答对不上约定就返回 null，不猜 */
export function parseReceipt(data: Json | null, skinSite: string, pageHost: string): Receipt | null {
  const state = receiptStates.find((name) => name === data?.status), at = data?.expiresAt;
  if (!data || !state || typeof at !== 'number' || !Number.isSafeInteger(at) || at <= 0) return null;
  const receipt = { state, expires: at * 1000 };
  if (state === 'approved') return typeof data.invite_code === 'string' && /^[0-9a-f]{32}$/.test(data.invite_code) ? { ...receipt, code: data.invite_code, register: trustedRegister(data.registerUrl, skinSite, pageHost) } : null;
  if (state === 'rejected') return typeof data.publicReason === 'string' ? { ...receipt, reason: data.publicReason } : null;
  return receipt;
}
export async function lookUp(token: string, skinSite: string, pageHost: string): Promise<Looked> {
  const { status, data, wait, now } = await post(RECEIPT_URL, JSON.stringify({ token }));
  const receipt = status === 200 ? parseReceipt(data, skinSite, pageHost) : null;
  if (receipt) return { ok: true, receipt, drift: now - Date.now() };
  return { ok: false, missing: status === 404 && data !== null, wait, message: status === 0 ? '请求超时未收到响应，请检查网络后再试。' : status === 200 ? '查询返回数据异常，请稍后再试。' : wordsOf(data) ?? (status === 429 ? '查询过于频繁，请稍后再试。' : '查询服务暂时不可用，请稍后再试。') };
}

const DAY = 86_400_000;
/** 等待审核 7 天，有结果以后再留 48 小时；由截止时间倒推，接口不另外给 */
export const startedAt = ({ state, expires }: Receipt): number => expires - (state === 'pending' ? 7 : 2) * DAY;
export function timeLeft(ms: number): string {
  if (ms < 60_000) return '不到 1 分钟';
  const minutes = Math.floor(ms / 60_000), days = Math.floor(minutes / 1440), hours = Math.floor(minutes / 60) % 24, rest = minutes % 60;
  return [days && `${days} 天`, hours && `${hours} 小时`, !days && rest && `${rest} 分钟`].filter(Boolean).join(' ');
}

/** 私密链接要显示或打开的两个页面只许连本站：前面的 Cloudflare 自己插进来的统计脚本也会被浏览器拦下 */
export const sealedPolicy = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'";
/**
 * 读出网址里 # 后面的凭证，并马上把它从地址栏和历史记录里拿掉。
 * 返回 64 位凭证；空字符串是格式不对；null 是网址里没有。它会原样写进 <head>，不能引用函数外面的任何东西。
 */
export function takeHash(w: Window): string | null {
  const hash = w.location.hash;
  if (!hash) return null;
  w.history.replaceState(null, '', w.location.pathname);
  return /^#[0-9a-f]{64}$/.test(hash) ? hash.slice(1) : '';
}
/** 写进结果页 <head> 的一小段，赶在别的脚本前面。凭证留在函数里面，页面脚本用 takeReceipt() 取一次，取完这个入口就没了 */
export const receiptBoot = (): string => `(function(w){var t=(${takeHash.toString()})(w);w.takeReceipt=function(){var v=t;t=null;delete w.takeReceipt;return v}})(window)`;
