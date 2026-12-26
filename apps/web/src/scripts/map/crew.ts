/** 后台线程的调度：谁闲着给谁。取消时线程那边也停下 */
import type { Answer, Ask } from './thread';
type Job = Ask extends infer A ? A extends { readonly id: number } ? Omit<A, 'id'> : never : never;
/** 活已经派出去、随后才备齐的那部分，用同一个编号补给线程。没备成就不补，由派活的人收场 */
type Later = Promise<{ readonly leaves: readonly number[] }>;
export interface Crew { ask(job: Job, signal?: AbortSignal, later?: Later): Promise<Answer>; close(): void }
export function hire(count: number): Crew {
  const hands = Array.from({ length: count }, () => ({ worker: new Worker(new URL('./thread.ts', import.meta.url), { type: 'module' }), busy: 0 }));
  const waiting = new Map<number, { done(answer: Answer): void; fail(error: unknown): void }>();
  let serial = 0;
  for (const hand of hands) {
    hand.worker.onmessage = ({ data }: MessageEvent<Answer>) => { const one = waiting.get(data.id); if (!one) return; if ('error' in data) one.fail(new Error(data.error)); else one.done(data); };
    hand.worker.onerror = (event) => { event.preventDefault(); for (const one of [...waiting.values()]) one.fail(new Error('后台线程没能启动')); };
  }
  return {
    ask: (job, signal, later) => new Promise((resolve, reject) => {
      const id = ++serial, hand = hands.reduce((a, b) => (b.busy < a.busy ? b : a)), stop = (): void => { hand.worker.postMessage({ id, stop: true } satisfies Ask); end(); reject(new DOMException('取消', 'AbortError')); };
      const end = (): void => { waiting.delete(id); hand.busy--; signal?.removeEventListener('abort', stop); };
      if (signal?.aborted) { reject(new DOMException('取消', 'AbortError')); return; }
      hand.busy++;
      waiting.set(id, { done: (answer) => { end(); resolve(answer); }, fail: (error) => { end(); reject(error); } });
      signal?.addEventListener('abort', stop, { once: true });
      hand.worker.postMessage({ id, ...job });
      later?.then((rest) => { if (waiting.has(id)) hand.worker.postMessage({ id, ...rest }); }, () => undefined);
    }),
    close() { hands.forEach(({ worker }) => worker.terminate()); for (const one of [...waiting.values()]) one.fail(new DOMException('取消', 'AbortError')); }
  };
}
