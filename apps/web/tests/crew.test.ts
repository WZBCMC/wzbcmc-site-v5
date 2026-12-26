import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { hire } from '../src/scripts/map/crew';

class Hand {
  static all: Hand[] = [];
  readonly heard: Record<string, unknown>[] = []; ended = false;
  onmessage: ((event: { data: unknown }) => void) | null = null; onerror: unknown = null;
  constructor() { Hand.all.push(this); }
  postMessage(data: Record<string, unknown>): void { this.heard.push(data); }
  terminate(): void { this.ended = true; }
}
const files = { shell: '/shell', atlas: '/atlas', ground: '/ground' }, flush = (): Promise<void> => new Promise((done) => { setTimeout(done); });
beforeEach(() => { Hand.all = []; vi.stubGlobal('Worker', Hand); });
afterEach(() => { vi.unstubAllGlobals(); });

it('3D 地图的轻壳先开始下载，树叶名单到了用同一个编号补给同一个线程', async () => {
  const crew = hire(2); let give!: (rest: { leaves: number[] }) => void;
  const answer = crew.ask(files, undefined, new Promise((done) => { give = done; })), hand = Hand.all.find(({ heard }) => heard.length)!;
  expect(hand.heard).toEqual([{ id: 1, ...files }]);
  give({ leaves: [3, 7] }); await flush(); expect(hand.heard[1]).toEqual({ id: 1, leaves: [3, 7] });
  hand.onmessage!({ data: { id: 1, groups: [] } }); await expect(answer).resolves.toEqual({ id: 1, groups: [] });
});
it('名单没取到就不补，关掉以后等着的活都收场', async () => {
  const crew = hire(1), answer = crew.ask(files, undefined, Promise.reject(new Error('断网'))); answer.catch(() => undefined);
  await flush(); expect(Hand.all[0]!.heard).toHaveLength(1);
  crew.close(); await expect(answer).rejects.toThrow('取消'); expect(Hand.all[0]!.ended).toBe(true);
});
it('已经取消的活不再补消息', async () => {
  const stop = new AbortController(), crew = hire(1); let give!: (rest: { leaves: number[] }) => void;
  const answer = crew.ask(files, stop.signal, new Promise((done) => { give = done; })); answer.catch(() => undefined);
  stop.abort(); give({ leaves: [] }); await flush();
  expect(Hand.all[0]!.heard).toEqual([{ id: 1, ...files }, { id: 1, stop: true }]); await expect(answer).rejects.toThrow('取消');
});
