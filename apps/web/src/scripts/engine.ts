/**
 * 后台线程里的模型，由 remote.ts 开。建立显卡画面、编译、画每一帧都在这里，网页那边一点也不用等。
 * 网页每滚一下发来一帧，只画最新的那一张；显卡还欠着两张没画完就先等着，画面不会越积越晚。
 * 两张之间至少隔 BREATH 毫秒：高刷新率屏幕上一秒会发来 240 张，全画的话显卡腾不出手拼网页本身，滚动反而一顿一顿。
 */
import { createEngine, loadParts, type Engine } from './model';
import type { News, Order, Shot } from './remote';

const page = self as unknown as { onmessage: ((event: MessageEvent<Order>) => void) | null; postMessage(news: News, hand?: Transferable[]): void };
let engine: Engine | null = null, next: Shot | null = null, owing = 0, ended = 0, began = -Infinity, timer = 0;
/** 一秒最多约 140 张，再多眼睛也分不出来 */
const BREATH = 7;

const pump = (): void => {
  if (!engine || !next || owing >= 2 || timer) return;
  const early = BREATH - (performance.now() - began);
  if (early > 1) { timer = self.setTimeout(() => { timer = 0; pump(); }, early); return; }
  const { frame, size, density } = next, from = began = performance.now();
  next = null; owing++;
  engine.draw(frame, size, density);
  void engine.idle().then(() => {
    const now = performance.now();
    page.postMessage(now - Math.max(from, ended)); // 显卡画这一张用了多久，画得慢时网页会把精度降一档
    ended = now; owing--; pump();
  });
};
page.onmessage = ({ data }) => {
  if (data === 'lamps') { const told = (): void => page.postMessage('lamps'); void engine?.lamps().then(told, told); return; }
  if ('parts' in data) { // 校园沙盘在网页里画，只请这边把数据备好（remote.ts 的 fetchParts）
    loadParts(data.parts).then((parts) => page.postMessage({ parts }, [parts.mesh.data.buffer, parts.area.data.buffer, parts.sun, parts.sky, parts.paint, parts.shade]), () => page.postMessage('none'));
    return;
  }
  if (!('canvas' in data)) { next = data; pump(); return; }
  createEngine(data.canvas, data.version, { ...(data.seed && { seed: data.seed }), onLost: () => page.postMessage('lost') })
    .then((made) => { engine = made; page.postMessage(made ? 'ready' : 'none'); }, () => page.postMessage('none'));
};
