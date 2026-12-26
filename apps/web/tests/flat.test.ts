import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Oblique } from '../src/lib/map/data';
import { NONE } from '../src/lib/map/plane';
import { skyIds } from '../src/lib/sky';
import { openFlat } from '../src/scripts/map/flat';
import type { MapScene, SceneHost } from '../src/scripts/map/scene';

/** 真的把 2D 地图开起来，只把画笔换成记账的：画了什么、画布多大、桌面怎么摆 */
let fills = 0, shifts: (readonly number[])[] = [], quality: string[] = [], scene: MapScene | undefined;
const TILE = 512, square = [[-200, -900], [900, -900], [900, 0], [-200, 0]] as const;
const north: Oblique = {
  matrix: { u: [8, 0, 0, 1864], v: [0, 0, 8, 7808] }, density: 8, heading: 0, el: 90, ground: -60, width: 10240, height: 8192, content: [440, 160, 9888, 7912], tile: TILE, levels: [.125, 1],
  skies: Object.fromEntries(skyIds.map((id) => [id, { thumb: `${id}.webp`, tiles: [[], []] }])) as unknown as Oblique['skies'], anchors: {}
};
const leaning: Oblique = { ...north, matrix: { u: [8, 0, 8, 5040], v: [-4, -10, 4, 6904] }, heading: 45, el: 30 };
const pen = (canvas: HTMLCanvasElement): object => new Proxy({ canvas, matrix: [] as readonly number[] } as Record<string, unknown>, {
  get: (own, name: string) => {
    if (name in own) return own[name];
    if (name === 'createRadialGradient') return () => ({ addColorStop: () => undefined });
    if (name === 'createImageData') return (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) });
    if (name === 'setTransform') return (...to: number[]) => { own.matrix = to; };
    if (name === 'fill') return () => { fills++; shifts.push(own.matrix as readonly number[]); };
    return () => undefined;
  },
  set: (own, name: string, value) => { if (name === 'imageSmoothingQuality') quality.push(value as string); own[name] = value; return true; }
});
const open = (map: Oblique, ratio = 3): { frame: HTMLElement; scene: MapScene; canvas: HTMLCanvasElement } => {
  vi.stubGlobal('devicePixelRatio', ratio);
  const frame = document.createElement('div'); document.body.append(frame);
  Object.defineProperties(frame, { clientWidth: { value: 390 }, clientHeight: { value: 844 } });
  const pack = { origin: [-233, -976], size: [1236, 989], boxes: [], edge: square, holes: [], oblique: map } as unknown as SceneHost['pack'];
  const quiet = (): void => undefined, host: SceneHost = { frame, pack, inset: () => NONE, still: () => false, reduced: true, saveData: false, onMove: quiet, onPick: quiet, onReady: quiet, onLost: quiet, onBroken: quiet };
  scene = openFlat(host, map, {}, 'day'); return { frame, scene, canvas: frame.querySelector('canvas')! };
};
const frames: FrameRequestCallback[] = [], draw = (): void => { for (const one of frames.splice(0)) one(performance.now()); };

beforeEach(() => {
  fills = 0; shifts = []; quality = []; frames.length = 0; document.body.innerHTML = '';
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run)); vi.stubGlobal('cancelAnimationFrame', () => undefined);
  vi.stubGlobal('Path2D', class { });
  const pens = new WeakMap<HTMLCanvasElement, object>();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) { if (!pens.has(this)) pens.set(this, pen(this)); return pens.get(this) as never; });
  Object.defineProperty(HTMLImageElement.prototype, 'decode', { configurable: true, value: () => new Promise(() => undefined) });
});
afterEach(() => { scene?.close(); scene = undefined; vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('2D 地图：正北朝上的底图', () => {
  it('画布最多按两倍像素画：三倍屏的手机不多取图，一倍屏也不放大', () => {
    expect([open(north, 3).canvas.width, open(north, 2).canvas.width, open(north, 1).canvas.width]).toEqual([780, 780, 390]);
    expect(open(north, 3).canvas.height).toBe(1688);
  });
  it('侧边的厚度一层层往下错，横向不动；斜着看的旧图已经画了厚度，不再补', () => {
    open(north); draw(); expect(fills).toBeGreaterThan(2);
    const [first, last] = [shifts[0]!, shifts.at(-1)!];
    expect(first[4]).toBeCloseTo(last[4]!); expect(first[5]! - last[5]!).toBeGreaterThan(0); expect(first.slice(0, 4)).toEqual(last.slice(0, 4));
    scene!.close(); fills = 0; open(leaning); draw(); expect(fills).toBe(0);
  });
  it('换到 3D 时俯角收在 88°，朝正北；旧的斜视图照原样带过去', () => {
    expect(open(north).scene.lean).toEqual({ heading: 0, el: 88 }); expect(open(leaning).scene.lean).toEqual({ heading: 45, el: 30 });
  });
  it('从正上方看，稍微放大就写出一栋一栋的楼名；斜着看要多放大一些', () => {
    const fit = (map: Oblique): number => { const { scene } = open(map); return scene.brink!() / scene.where().scale!; };
    expect(fit(north)).toBeCloseTo(1.1); expect(fit(leaning)).toBeCloseTo(1.5);
  });
});
