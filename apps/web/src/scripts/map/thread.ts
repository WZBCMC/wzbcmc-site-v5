/** 后台线程：取文件、解压、解码，做完把数据整块交回去（不复制）。每件事都能中途取消 */
import { buffersOf, readChunk, readShell, type Group, type Shell } from './decode';

export type Ask = { readonly id: number } & ({ readonly chunk: string } | { readonly shell: string; readonly atlas: string; readonly ground: string } | { readonly leaves: readonly number[] } | { readonly stop: true });
export type Answer = { readonly id: number } & ({ readonly groups: readonly Group[] } | { readonly shell: Shell } | { readonly error: string });
/** 轻壳先开始下载，哪些材质是树叶要等材质表到了才知道，随后用同一个编号补一条消息过来 */
const jobs = new Map<number, AbortController>(), late = new Map<number, (rows: readonly number[]) => void>(), scope = self as unknown as { onmessage: ((event: MessageEvent<Ask>) => void) | null; postMessage(data: Answer, hand?: Transferable[]): void };

scope.onmessage = ({ data }) => {
  const { id } = data;
  if ('stop' in data) { jobs.get(id)?.abort(); jobs.delete(id); late.delete(id); return; }
  if ('leaves' in data) { late.get(id)?.(data.leaves); late.delete(id); return; }
  const job = new AbortController();
  jobs.set(id, job);
  // 网址带着版本号，取过的直接用缓存：显卡掉线重建、2D 3D 来回换都不用再下一遍
  const get = async (url: string): Promise<Response> => { const answer = await fetch(url, { signal: job.signal, cache: 'force-cache' }); if (!answer.ok) throw new Error(`${answer.status} ${url}`); return answer; };
  const work = async (): Promise<void> => {
    if ('chunk' in data) { const groups = readChunk(await (await get(data.chunk)).arrayBuffer()); if (!job.signal.aborted) scope.postMessage({ id, groups }, buffersOf(groups)); return; }
    const leaves = new Promise<readonly number[]>((done) => { late.set(id, done); });
    const [model, atlas, ground] = await Promise.all([
      get(data.shell).then((answer) => new Response(answer.body!.pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()),
      get(data.atlas).then((answer) => answer.arrayBuffer()),
      get(data.ground).then((answer) => answer.arrayBuffer(), () => undefined)
    ]);
    const shell = readShell(model, atlas, await leaves, ground);
    scope.postMessage({ id, shell }, [shell.quads.buffer, shell.atlas.buffer, shell.terrain.top.buffer as ArrayBuffer]);
  };
  work().catch((error: unknown) => { if (!job.signal.aborted) scope.postMessage({ id, error: String(error) }); }).finally(() => { jobs.delete(id); late.delete(id); });
};
