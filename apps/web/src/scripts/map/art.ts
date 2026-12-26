/**
 * 2D 地图的底图：取哪些图、画在哪里、换天色时怎么过渡。手势、标记、桌面在 flat.ts。
 * 两种底图对外一个样：带投影矩阵的图（四种天色、四级分块）和更早数据包的俯视图（白天、夜里两套）。
 */
import type { Flat, Oblique, Tile } from '../../lib/map/data';
import { tilesIn, type Frame, type Plane } from '../../lib/map/plane';
import type { Sky } from '../../lib/sky';

/** 图片架：一次最多取六张（手机上三张），太久没用到的扔掉，取不到的不再试 */
export class Shelf {
  readonly #images = new Map<string, HTMLImageElement | 'wait' | 'bad'>(); #queue: readonly string[] = []; #busy = 0; #closed = false;
  constructor(private readonly limit: number, private readonly landed: (url: string, ok: boolean) => void, private readonly lanes = 6) {}
  get(url: string): HTMLImageElement | undefined { const image = this.#images.get(url); if (typeof image !== 'object') return undefined; this.#images.delete(url); this.#images.set(url, image); return image; }
  bad(url: string): boolean { return this.#images.get(url) === 'bad'; }
  /** 现在想要哪些，要紧的在前。上一次想要、还没开始取的就不取了 */
  want(urls: readonly string[]): void { this.#queue = urls.filter((url) => !this.#images.has(url)); this.#pump(); }
  close(): void { this.#closed = true; this.#queue = []; this.#images.clear(); }
  #pump(): void {
    while (this.#busy < this.lanes && this.#queue.length && !this.#closed) {
      const [url, ...rest] = this.#queue as [string, ...string[]], image = new Image(); this.#queue = rest;
      if (this.#images.has(url)) continue;
      this.#busy++; this.#images.set(url, 'wait'); image.decoding = 'async'; image.src = url;
      const done = (ok: boolean): void => {
        this.#busy--; if (this.#closed) return;
        this.#images.delete(url); this.#images.set(url, ok ? image : 'bad');
        for (const [old, one] of this.#images) { if (this.#images.size <= this.limit) break; if (typeof one === 'object' && old !== url) this.#images.delete(old); }
        this.landed(url, ok); this.#pump();
      };
      image.decode().then(() => done(true), () => done(false));
    }
  }
}

export interface Look { readonly view: Plane; readonly size: Frame; /** 屏幕一个像素里有几个画布像素 */ readonly density: number; /** 正要飞去的地方：先取那里的图 */ readonly heading: Plane; /** 正在快速缩放：先不取，免得每一级都取一遍 */ readonly rushing: boolean }
export interface Art {
  /** 能看了没有：最小的那张底图到了 */ ready(): boolean; /** 清单里有，图却取不到 */ broken(): boolean;
  sky(id: Sky, instant: boolean): void;
  /** 画一遍，顺便去取还缺的；返回要不要接着画下一帧 */ paint(look: Look, time: number): boolean;
}
type Put = (image: HTMLImageElement, from: readonly [x: number, y: number, w: number, h: number], x: number, z: number, w: number, h: number) => void;
/** 边线都落在整像素上，相邻两块之间不会露缝 */
const putter = (pen: CanvasRenderingContext2D, { view, density }: Look): Put => {
  const s = view.scale * density, left = pen.canvas.width / 2 - view.x * s, top = pen.canvas.height / 2 - view.z * s;
  return (image, [ix, iy, iw, ih], x, z, w, h) => { const a = Math.round(left + x * s), b = Math.round(top + z * s); pen.drawImage(image, ix, iy, iw, ih, a, b, Math.round(left + (x + w) * s) - a, Math.round(top + (z + h) * s) - b); };
};
const FADE = 700;
/** 图里一个像素在屏幕上不到一个像素才平滑；放得更大就关掉，方块的边保持锋利 */
export const crispAt = (canvasPerBlock: number, imagePerBlock: number): boolean => canvasPerBlock >= imagePerBlock * .999;
/** 用哪一级：刚好够清楚的那一级，差一成以内不换 */
export const levelFor = (canvasPerBlock: number, density: number, levels: readonly number[]): number => { const at = levels.findIndex((scale) => scale * 1.1 >= canvasPerBlock / density); return at < 0 ? levels.length - 1 : at; };

/** 正北朝上的俯视图：白天一套、夜里一套 */
export function topArt(pen: CanvasRenderingContext2D, shelf: Shelf, flat: Flat, first: Sky): Art {
  let dark = first === 'night' ? 1 : 0, from = dark, to = dark, at = -Infinity;
  return {
    ready: () => !!shelf.get(flat.thumb), broken: () => shelf.bad(flat.thumb),
    sky(id, instant) { from = dark; to = id === 'night' ? 1 : 0; at = instant ? -Infinity : performance.now(); },
    paint(look, time) {
      if (dark !== to) dark = from + (to - from) * Math.min(1, Math.max(0, (time - at) / FADE));
      const put = putter(pen, look), [x0, z0] = flat.origin, span = flat.tile / flat.density, thumb = shelf.get(flat.thumb), lack: string[] = [flat.thumb];
      pen.imageSmoothingEnabled = true; pen.imageSmoothingQuality = 'high';
      if (thumb) put(thumb, [0, 0, thumb.naturalWidth, thumb.naturalHeight], x0, z0, flat.width / flat.density, flat.height / flat.density);
      pen.imageSmoothingEnabled = !crispAt(look.view.scale * look.density, flat.density);
      const layer = (tiles: readonly Tile[], alpha: number): void => {
        if (alpha <= 0) return;
        pen.globalAlpha = alpha;
        for (const tile of tilesIn(tiles, flat, look.view, look.size)) { const image = shelf.get(tile.url); if (image) put(image, [0, 0, image.naturalWidth, image.naturalHeight], x0 + tile.x * span, z0 + tile.z * span, image.naturalWidth / flat.density, image.naturalHeight / flat.density); else lack.push(tile.url); }
        pen.globalAlpha = 1;
      };
      if (dark < 1) layer(flat.day, 1);
      layer(flat.night, dark); shelf.want(lack);
      return dark !== to;
    }
  };
}

/**
 * 带投影矩阵的图（正上方或斜着看都行）：四种天色各一整套，光已经画在图里。
 * 每个格位只画手上最清楚的那一张：这一级没到就用上一级对应的那一角，再没有就用缩略图。不叠着画，边上才不会糊出一圈。
 */
export function slantArt(pen: CanvasRenderingContext2D, shelf: Shelf, map: Oblique, first: Sky, thrifty = false): Art {
  let from = first, to = first, begun: number | undefined;
  const last = map.levels.length - 1, index = new Map<readonly Tile[], ReadonlyMap<string, string>>();
  const find = (tiles: readonly Tile[], x: number, z: number): string | undefined => { let own = index.get(tiles); if (!own) index.set(tiles, own = new Map(tiles.map((tile) => [`${tile.x}_${tile.z}`, tile.url]))); return own.get(`${x}_${z}`); };
  const grid = (level: number): Pick<Flat, 'origin' | 'density' | 'tile'> => ({ origin: [0, 0], density: map.density * map.levels[level]!, tile: map.tile });
  return {
    ready: () => !!shelf.get(map.skies[to].thumb), broken: () => shelf.bad(map.skies[to].thumb),
    sky(id, instant) { if (id !== to) { if (begun !== undefined) from = to; to = id; begun = undefined; } if (instant) { from = id; begun = undefined; } },
    paint(look, time) {
      if (from !== to && begun === undefined && (shelf.get(map.skies[to].thumb) || shelf.bad(map.skies[to].thumb))) begun = time; // 新天色的缩略图到了才开始换；取不到也不干等
      const mix = from === to ? 1 : begun === undefined ? 0 : Math.min(1, (time - begun) / FADE);
      if (mix === 1) { from = to; begun = undefined; }
      const put = putter(pen, look), s = look.view.scale * look.density, level = levelFor(s, map.density, map.levels), box = grid(level), span = map.tile / box.density;
      pen.imageSmoothingEnabled = !(level === last && crispAt(s, map.density)); pen.imageSmoothingQuality = look.rushing ? 'medium' : 'high'; // 正在快速缩放：先画快一点，停下来那一帧再画细
      const layer = (sky: Sky, alpha: number): void => {
        if (alpha <= 0) return;
        const { thumb, tiles } = map.skies[sky]; pen.globalAlpha = alpha;
        for (const { x, z, url } of tilesIn(tiles[level]!, box, look.view, look.size)) {
          let image = shelf.get(url), part = 1;
          for (let up = level - 1; !image && up >= 0; up--) { part *= 2; const over = find(tiles[up]!, Math.floor(x / part), Math.floor(z / part)); if (over) image = shelf.get(over); }
          if (image) { const side = map.tile / part; put(image, [x % part * side, z % part * side, side, side], x * span, z * span, span, span); continue; }
          const small = shelf.get(thumb); if (!small) continue;
          const wide = small.naturalWidth * map.tile / (map.width * map.levels[level]!), tall = small.naturalHeight * map.tile / (map.height * map.levels[level]!);
          put(small, [x * wide, z * tall, wide, tall], x * span, z * span, span, span);
        }
        pen.globalAlpha = 1;
      };
      if (mix < 1) layer(from, 1);
      layer(to, mix);
      // 先要新天色的缩略图，再要最粗的一级垫底，然后才是眼前这些
      const { thumb, tiles } = map.skies[to], goal = levelFor(look.heading.scale * look.density, map.density, map.levels);
      shelf.want([thumb, ...(thrifty ? [] : tiles[0]!.map(({ url }) => url)), ...(look.rushing ? [] : tilesIn(tiles[goal]!, grid(goal), look.heading, look.size).map(({ url }) => url))]);
      return from !== to && begun !== undefined;
    }
  };
}
