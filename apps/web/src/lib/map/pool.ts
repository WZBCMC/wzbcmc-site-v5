/**
 * 3D 高清块的显存池。
 * 离得近的先装，装满为止；要换新的，先把用不着的淡出、释放，腾出地方以后才去取，任何时候都不超过上限。
 * 正在取的也先把位置占好。镜头走远了，还没取完的直接取消。
 */
import type { Vec3 } from '../camera';
import type { Cell } from './data';

export const FADE = 300;
/** 已经装好的，走出装载范围多少倍才算用不着：显存还有富余时不急着放，回头再看就不用重装 */
const STAY = 2.2;
const MOST = 4;

/** 一片离眼睛多远；在里面就是 0 */
export const gap = ({ min, max }: Pick<Cell, 'min' | 'max'>, eye: Vec3): number => Math.hypot(...[0, 1, 2].map((k) => Math.max(min[k]! - eye[k]!, 0, eye[k]! - max[k]!)));
/**
 * 先后次序：近的在前，画面外的往后排，已经装着的占先，在边界上来回走才不会反复装卸。
 * look 是正看着的那一点：它四周的也算近。绕着它转一圈，这一片始终不变，不会边转边装卸。
 */
export function rank(cells: readonly Cell[], eye: Vec3, sees: (cell: Cell) => boolean, live: (key: number) => boolean, reach: number, look?: { readonly target: Vec3; readonly dist: number }): readonly Cell[] {
  return cells.map((cell) => { const far = gap(cell, eye), near = far * (sees(cell) ? 1 : 2.2), round = look ? gap(cell, look.target) * .5 + look.dist * .25 : Infinity; return { cell, far, at: Math.min(near, round) * (live(cell.key) ? .6 : 1) }; })
    .filter(({ cell, far }) => far < reach * (live(cell.key) ? STAY : 1)).sort((a, b) => a.at - b.at).map(({ cell }) => cell);
}

export interface PoolHooks<T> { load(cell: Cell, signal: AbortSignal): Promise<T>; free(item: T, cell: Cell): void; /** 0 = 还是轻壳，1 = 全是高清 */ show(cell: Cell, amount: number): void }
interface Held<T> { readonly cell: Cell; readonly stop?: AbortController; readonly item?: T; readonly amount: number }

export class Pool<T> {
  private readonly held = new Map<number, Held<T>>();
  private readonly bad = new Map<number, { times: number; until: number }>();
  private last = 0; private closed = false;
  /** 最多占到过多少 */ peak = 0;
  constructor(readonly budget: number, private readonly hooks: PoolHooks<T>, private readonly fade = FADE) {}
  get used(): number { let sum = 0; for (const { cell } of this.held.values()) sum += cell.size; return sum; }
  get loading(): number { let sum = 0; for (const { stop } of this.held.values()) if (stop) sum++; return sum; }
  /** 有没取到、还打算再试的 */ get failed(): boolean { return [...this.bad.values()].some(({ until }) => until < Infinity); }
  has = (key: number): boolean => this.held.has(key);
  get items(): readonly { cell: Cell; item: T; amount: number }[] { return [...this.held.values()].flatMap(({ cell, item, amount }) => (item === undefined ? [] : [{ cell, item, amount }])); }

  /** 每帧叫一次。返回 true：还有淡入淡出没走完 */
  step(ranked: readonly Cell[], now: number): boolean {
    if (this.closed) return false;
    const want = new Set<number>(), part = this.fade ? Math.min(50, Math.max(0, now - this.last)) / this.fade : 1; // 停了很久再动，也从头慢慢淡，不一下跳到底
    this.last = now;
    let sum = 0;
    for (const cell of ranked) { if (sum + cell.size > this.budget) break; sum += cell.size; want.add(cell.key); }
    let busy = false, fresh = false;
    for (const [key, one] of this.held) {
      const keep = want.has(key);
      if (one.stop) { if (!keep) { one.stop.abort(); this.held.delete(key); } continue; }
      if (keep && !one.amount) { busy = true; if (fresh) continue; fresh = true; } // 头一次露面要往显卡里传，一帧只传一片，画面才不会顿
      const amount = Math.min(1, Math.max(0, one.amount + (keep ? part : -part)));
      if (amount !== one.amount) { this.hooks.show(one.cell, amount); this.held.set(key, { ...one, amount }); busy = true; }
      if (!keep && !amount) { this.hooks.free(one.item!, one.cell); this.held.delete(key); }
    }
    let used = this.used, loading = this.loading;
    for (const cell of ranked) {
      if (!want.has(cell.key) || this.held.has(cell.key) || (this.bad.get(cell.key)?.until ?? 0) > now) continue;
      if (loading >= MOST || used + cell.size > this.budget) break; // 等旧的腾出来，不越过它去装更远的
      used += cell.size; loading++;
      this.fetch(cell, now);
    }
    this.peak = Math.max(this.peak, used);
    return busy;
  }
  private fetch(cell: Cell, now: number): void {
    const stop = new AbortController();
    this.held.set(cell.key, { cell, stop, amount: 0 });
    this.hooks.load(cell, stop.signal).then((item) => {
      if (stop.signal.aborted || this.closed) { this.hooks.free(item, cell); return; }
      this.bad.delete(cell.key);
      this.held.set(cell.key, { cell, item, amount: 0 });
    }, () => {
      if (stop.signal.aborted) return;
      this.held.delete(cell.key);
      const times = (this.bad.get(cell.key)?.times ?? 0) + 1;
      this.bad.set(cell.key, { times, until: times > 3 ? Infinity : now + 1500 * 3 ** times }); // 取不到就先看轻壳，隔一会儿再试，几次不行就算了
    });
  }
  close(): void {
    this.closed = true;
    for (const { cell, stop, item } of this.held.values()) { stop?.abort(); if (item !== undefined) this.hooks.free(item, cell); }
    this.held.clear();
  }
}
