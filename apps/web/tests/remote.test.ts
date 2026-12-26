import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Frame, Parts } from '../src/scripts/model';
import { fetchParts, openRemote, type News, type Order } from '../src/scripts/remote';

/** 假的后台线程：记下网页发来的话，由测试决定回什么 */
class FakeWorker {
  static last: FakeWorker;
  onmessage: ((event: { data: News }) => void) | null = null;
  onerror: (() => void) | null = null;
  readonly heard: Order[] = [];
  readonly terminate = vi.fn();
  constructor() { FakeWorker.last = this; }
  postMessage(order: Order): void { this.heard.push(order); }
  say(news: News): void { this.onmessage?.({ data: news }); }
}
const globals = globalThis as unknown as Record<string, unknown>, canvas = HTMLCanvasElement.prototype as unknown as Record<string, unknown>;
const before = { worker: globals.Worker, hand: canvas.transferControlToOffscreen };
const host = (): HTMLElement => { const el = document.createElement('div'); el.dataset.version = 'abc123'; return el; };
const frame = { grow: 1 } as unknown as Frame, size = { width: 800, height: 600 };

beforeEach(() => { globals.Worker = FakeWorker; canvas.transferControlToOffscreen = () => ({ far: true }); });
afterEach(() => { globals.Worker = before.worker; canvas.transferControlToOffscreen = before.hand; });

describe('模型放在后台线程里画', () => {
  it('先交出画布、数据指纹和楼从哪里立起来；那边说好了才放到页面上', async () => {
    const el = host(), opening = openRemote(el, { seed: [1, 2, 3, 4] });
    expect(FakeWorker.last.heard).toEqual([{ canvas: { far: true }, version: 'abc123', seed: [1, 2, 3, 4] }]);
    expect(el.childElementCount).toBe(0);
    FakeWorker.last.say('ready');
    expect(await opening).not.toBeNull();
    expect(el.querySelectorAll('canvas')).toHaveLength(1);
  });
  it.each<[string, (worker: FakeWorker) => void]>([['那边画不了', (worker) => worker.say('none')], ['文件没有取到', (worker) => worker.onerror?.()]])('%s：收拾干净，返回空，由页面自己画', async (_name, fail) => {
    const el = host(), opening = openRemote(el);
    fail(FakeWorker.last);
    expect(await opening).toBeNull();
    expect([FakeWorker.last.terminate.mock.calls.length, el.childElementCount]).toEqual([1, 0]);
  });
  it('浏览器不支持时直接返回空，不开线程', async () => {
    delete canvas.transferControlToOffscreen;
    expect(await openRemote(host())).toBeNull();
    canvas.transferControlToOffscreen = () => ({}); delete globals.Worker;
    expect(await openRemote(host())).toBeNull();
  });
  it('一帧发一次；显卡画得慢不慢由那边报回来；窗灯到了会说一声', async () => {
    const opening = openRemote(host()), worker = FakeWorker.last;
    worker.say('ready');
    const model = (await opening)!;
    model.draw(frame, size, 1.5);
    expect(worker.heard.at(-1)).toEqual({ frame, size, density: 1.5 });
    expect(model.pace!()).toBe(0); worker.say(31.5); expect(model.pace!()).toBe(31.5);
    let lit = false; const lamps = model.lamps().then(() => { lit = true; });
    expect(worker.heard.at(-1)).toBe('lamps'); expect(lit).toBe(false);
    worker.say('lamps'); await lamps; expect(lit).toBe(true);
  });
  it('显卡掉线时拿走画布并通知页面；离开页面时线程一并关掉', async () => {
    const el = host(), lost = vi.fn(), opening = openRemote(el, { onLost: lost }), worker = FakeWorker.last;
    worker.say('ready'); await opening;
    worker.say('lost');
    expect([lost.mock.calls.length, el.childElementCount, worker.terminate.mock.calls.length]).toEqual([1, 0, 1]);
    const again = openRemote(el); FakeWorker.last.say('ready'); (await again)!.dispose();
    expect([el.childElementCount, FakeWorker.last.terminate.mock.calls.length]).toEqual([0, 1]);
  });
  it('首页用后台线程，画不了才退回网页里画；沙盘的标记要和模型同一帧动，仍在网页里画', () => {
    const source = (name: string): string => readFileSync(resolve(process.cwd(), 'src/scripts', name), 'utf8');
    expect(source('opening.ts')).toMatch(/await openRemote\(host, options\) \?\? await \(await import\('\.\/model'\)\)\.openModel\(host, options\)/);
    expect(source('sandbox.ts')).not.toContain('openRemote');
    expect(source('sandbox.ts')).toContain('fetchParts(');
  });
  it('沙盘的数据在后台线程里备好再整份交过来，交完就关掉；备不好、没有后台线程都不硬等，由网页自己取', async () => {
    globals.OffscreenCanvas = class {};
    try {
      const parts = { mesh: {} } as unknown as Parts, asked = fetchParts('abc123'), worker = FakeWorker.last;
      expect(worker.heard).toEqual([{ parts: 'abc123' }]); // 只要数据，不交画布：显卡不会为它忙第二遍
      worker.say({ parts }); expect(await asked).toBe(parts); expect(worker.terminate).toHaveBeenCalledTimes(1);
      const failed = fetchParts('abc123'); FakeWorker.last.say('none'); expect(await failed).toBeUndefined();
      const broken = fetchParts('abc123'); FakeWorker.last.onerror!(); expect(await broken).toBeUndefined();
      globals.Worker = undefined; expect(await fetchParts('abc123')).toBeUndefined();
    } finally { delete globals.OffscreenCanvas; }
  });
});
