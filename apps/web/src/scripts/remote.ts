/**
 * 把模型放到后台线程里画（engine.ts），网页这边只告诉它「现在该画成什么样」。
 * 刚打开网页时显卡往往还在忙玻璃和照片，这时在网页里建立 3D 画面要排队等它，慢的机器上超过一秒，期间动画全停；放到后台线程里等，网页照常动。
 * 浏览器不支持、或者那边画不了时返回 null，由调用的地方改用 openModel() 在网页里画。
 */
import type { Frame, Model, ModelOptions, Parts, Size } from './model';

export interface Shot { readonly frame: Frame; readonly size: Size; readonly density: number }
/** 发过去的：先交出画布，之后一帧一帧地画；lamps = 去取夜里的窗灯；parts = 只把数据备好，不画 */
export type Order = { readonly canvas: OffscreenCanvas; readonly version: string; readonly seed?: NonNullable<ModelOptions['seed']> } | { readonly parts: string } | Shot | 'lamps';
/** 发回来的：ready = 可以画了，none = 画不了，lost = 显卡掉线，lamps = 窗灯到了，数字 = 上一帧显卡用了多少毫秒，parts = 备好的数据 */
export type News = 'ready' | 'none' | 'lost' | 'lamps' | number | { readonly parts: Parts };

const thread = (): Worker => new Worker(new URL('./engine.ts', import.meta.url), { type: 'module' });

/**
 * 校园沙盘要跟着手转，照片标记得和模型同一帧动，所以仍在网页里画。
 * 取文件、解压、还原十万个矩形、解码贴图这些都不碰显卡，放在后台线程里做完再整份交过来（不复制），网页只剩下交给显卡这一步。
 * 以前是让后台线程把整套画面先建一遍再丢掉，显卡等于做两遍，正好撞上换页的动画，画面就停住了。
 * 做不了、太慢都返回 undefined，由 openModel() 自己取。
 */
export async function fetchParts(version: string, wait = 8000): Promise<Parts | undefined> {
  if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function') return undefined;
  const worker = thread();
  const parts = await new Promise<Parts | undefined>((done) => {
    worker.onmessage = ({ data }: MessageEvent<News>) => done(typeof data === 'object' ? data.parts : undefined);
    worker.onerror = () => done(undefined);
    setTimeout(done, wait);
    worker.postMessage({ parts: version } satisfies Order);
  });
  worker.terminate();
  return parts;
}

export async function openRemote(host: HTMLElement, options: ModelOptions = {}): Promise<Model | null> {
  if (typeof Worker !== 'function' || typeof HTMLCanvasElement.prototype.transferControlToOffscreen !== 'function') return null;
  const canvas = document.createElement('canvas'), worker = thread(), waiting: (() => void)[] = [];
  let took = 0;
  const close = (): void => { worker.terminate(); canvas.remove(); };
  const send = (order: Order, hand: Transferable[] = []): void => worker.postMessage(order, hand);
  const ready = await new Promise<boolean>((resolve) => {
    worker.onerror = () => resolve(false);
    worker.onmessage = ({ data }: MessageEvent<News>) => {
      if (typeof data === 'number') took = data;
      else if (data === 'lamps') waiting.splice(0).forEach((done) => done());
      else if (data === 'lost') { close(); options.onLost?.(); }
      else resolve(data === 'ready');
    };
    const far = canvas.transferControlToOffscreen();
    send({ canvas: far, version: host.dataset.version ?? '', ...(options.seed && { seed: options.seed }) }, [far]);
  });
  if (!ready) { close(); return null; }
  host.replaceChildren(canvas);
  return {
    draw: (frame, size, density) => send({ frame, size, density }),
    lamps: () => new Promise((done) => { waiting.push(done); send('lamps'); }),
    pace: () => took,
    dispose: close
  };
}
