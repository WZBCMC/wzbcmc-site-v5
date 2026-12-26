import { describe, expect, it } from 'vitest';
import { buildings } from '../src/lib/massing';
import { CENTRE, places } from '../src/lib/campus';
import { cellFor, createTint, dyeAt, LATE, RAGGED, reachFrom, type Paint, type Tint } from '../src/scripts/tint';

const FRAME = 16, count = places.length, at = (i: number): readonly [number, number] => [places[i]!.at[0], places[i]!.at[2]];
const reach = reachFrom(CENTRE[0], CENTRE[2]);
/** 往前走这么多毫秒，返回每一帧的样子 */
const clock = (tint: Tint): ((ms: number) => Paint[]) => { let time = 0; return (ms) => { const out: Paint[] = []; for (const end = time + ms; time < end;) { time += FRAME; tint.step(time); out.push(tint.read()); } return out; }; };
const spread = (tint: Tint): void => tint.spread(CENTRE[0], CENTRE[2], 16, reach);
/** 前沿过了某一处的正中多远；先后不齐的那一段（到 BAND 为止）里，这一处正在一格一格翻过来 */
const BAND = 16 * RAGGED + 80 * LATE, past = ({ wave }: Paint, i: number): number => (wave ? wave.radius - Math.hypot(at(i)[0] - wave.x, at(i)[1] - wave.z) : -1);
/** 某一处现在看上去有多浓：底色、单独的颜色、推过来的方格，取最浓的一个 */
const strength = (paint: Paint, i: number): number => Math.max(paint.colour, paint.focus[i]!, past(paint, i) > BAND ? paint.wave!.strength : 0);
const turning = (paint: Paint, i: number): boolean => { const by = past(paint, i); return by > 0 && by <= BAND; };

describe('选中一处：周围褪回白膜', () => {
  it('约 450 毫秒褪完，选中的那一处从头到尾都是原色，不会先暗一下', () => {
    const tint = createTint(count), go = clock(tint);
    tint.fade(1); tint.settle();
    tint.only(3);
    const frames = go(430);
    expect(frames.every((paint) => strength(paint, 3) === 1)).toBe(true);
    expect(strength(frames[12]!, 5)).toBeGreaterThan(.3); // 走到一半，周围还留着一半颜色
    expect(strength(frames.at(-1)!, 5)).toBeGreaterThan(0);
    expect(strength(go(60).at(-1)!, 5)).toBe(0);
    expect(tint.step(1e6)).toBe(false); // 做完就停，不空转
  });
});

describe('回到全景：从中心一格一格染满', () => {
  it('方格的前沿一路往外推，约 700 毫秒铺满整座校园', () => {
    const tint = createTint(count), go = clock(tint);
    spread(tint);
    const frames = go(720), radii = frames.flatMap(({ wave }) => (wave ? [wave.radius] : []));
    expect(radii.length * FRAME).toBeGreaterThan(640);
    for (let i = 1; i < radii.length; i++) expect(radii[i]).toBeGreaterThan(radii[i - 1]!);
    expect(radii.at(-1)).toBeGreaterThan(reach);
    expect(frames.at(-1)).toEqual({ colour: 1, focus: places.map(() => 0), wave: undefined });
  });
  it('刚才选中的那一处一直留着颜色，等方格推到', () => {
    const tint = createTint(count), go = clock(tint);
    tint.only(4); tint.settle(); spread(tint);
    expect(go(720).every((paint) => strength(paint, 4) === 1)).toBe(true);
  });
  it('已经是整座原色时再点全景，什么也不放', () => {
    const tint = createTint(count);
    tint.fade(1); tint.settle(); spread(tint);
    expect(tint.step(16)).toBe(false);
    expect(tint.read().wave).toBeUndefined();
  });
});

describe('中途改主意', () => {
  it('推到一半点了一处：推过的方格从现在的浓度褪掉，不是一下子消失', () => {
    const tint = createTint(count), go = clock(tint);
    spread(tint); const before = go(320).at(-1)!;
    tint.only(0);
    const frames = go(500);
    expect(frames[0]!.wave!.radius).toBe(before.wave!.radius);
    expect(frames[0]!.wave!.strength).toBeGreaterThan(.95);
    expect(frames.at(-1)!.wave).toBeUndefined();
    expect(frames.at(-1)!.focus.map((value) => value > 0)).toEqual(places.map((_, i) => i === 0));
  });
  it('还没褪完又回到全景：前沿接着往外走，不从头再来', () => {
    const tint = createTint(count), go = clock(tint);
    spread(tint); go(320); tint.only(0);
    const half = go(200).at(-1)!;
    spread(tint);
    const next = go(FRAME)[0]!;
    expect(next.wave!.radius).toBeGreaterThanOrEqual(half.wave!.radius);
    expect(next.wave!.strength).toBeGreaterThanOrEqual(half.wave!.strength);
  });
  it('怎么乱点都不跳：任何一帧里，每一处的颜色最多变一小步；停手以后一定停稳', () => {
    let seed = 7;
    const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const tint = createTint(count), go = clock(tint);
    let last = tint.read();
    for (let round = 0; round < 400; round++) {
      const pick = Math.floor(random() * count);
      if (random() < .4) spread(tint); else tint.only(pick);
      for (const next of go(FRAME * Math.ceil(random() * 22))) {
        // 比的是看上去有多浓。方格正推过的那几处除外：那里本来就是一格一格翻过来的
        for (let i = 0; i < count; i++) if (!turning(next, i) && !turning(last, i)) expect(Math.abs(strength(next, i) - strength(last, i)), `第 ${round} 轮，${places[i]!.name}`).toBeLessThan(.14);
        if (next.wave && last.wave) { expect(Math.abs(next.wave.strength - last.wave.strength)).toBeLessThan(.14); expect(next.wave.radius - last.wave.radius).toBeLessThan(reach / 20); }
        last = next;
      }
    }
    go(1200);
    expect(tint.step(1e9)).toBe(false);
  });
  it('减少动态效果时一步到位', () => {
    const tint = createTint(count);
    spread(tint); tint.settle(); expect(tint.read()).toEqual({ colour: 1, focus: places.map(() => 0), wave: undefined });
    tint.only(2); tint.settle(); expect(tint.read()).toEqual({ colour: 0, focus: places.map((_, i) => (i === 2 ? 1 : 0)), wave: undefined });
  });
});

describe('方格的大小和要走多远', () => {
  it('方格在屏幕上大约 11 像素见方，手机和大屏都是细格子，但看得出是一格一格的；边缘两三格先后不齐', () => {
    for (const scale of [.4, .7, 1.1, 1.8]) { const pixels = cellFor(scale) * scale; expect(pixels, String(scale)).toBeGreaterThan(8); expect(pixels, String(scale)).toBeLessThan(14); }
    expect(RAGGED).toBeGreaterThanOrEqual(2); expect(RAGGED).toBeLessThanOrEqual(3);
  });
  it('从任何一处推出去，都推得到最远的那栋楼', () => {
    for (const { at: [x, , z] } of places) for (const { box: [west, east, north, south] } of buildings) for (const cx of [west, east]) for (const cz of [north, south]) expect(Math.hypot(cx - x, cz - z)).toBeLessThan(reachFrom(x, z) + 16 * 6);
  });
});

describe('首页开场的颜色：滚到哪里，推到哪里', () => {
  const paint = (t: number, soft = false): Paint => dyeAt(t, CENTRE[0], CENTRE[2], 16, reach, soft), steps = Array.from({ length: 101 }, (_, i) => i / 100);
  it.each([['一格一格', false], ['柔和铺开', true]])('%s：往下滚前沿一路往外，往回滚原路收回来；没有开关，也没有记忆', (_name, soft) => {
    const down = steps.map((t) => paint(t, soft)), up = [...steps].reverse().map((t) => paint(t, soft)).reverse(), radius = down.slice(1, -1).map(({ wave }) => wave!.radius);
    expect(up).toEqual(down);
    for (let i = 1; i < radius.length; i++) expect(radius[i]! - radius[i - 1]!).toBeCloseTo(radius[0]!, 6); // 匀速，停在哪里都一样
    expect(down.every(({ wave }) => !wave || wave.strength === 1)).toBe(true);
  });
  it('两头接得上：刚开始时一格都没染，快到底时整座已经染满，换成整座原色看不出来', () => {
    expect(paint(0)).toMatchObject({ colour: 0 }); expect(paint(0).wave).toBeUndefined(); expect(paint(.001).wave!.radius).toBeLessThan(1);
    expect(paint(1)).toMatchObject({ colour: 1 }); expect(paint(1).wave).toBeUndefined();
    expect(paint(.9999).wave!.radius).toBeGreaterThan(reach + BAND);
  });
  it('不同机位的天色不分格子：用负数告诉着色器，过渡带很宽', () => {
    expect(paint(.5).wave!.cell).toBe(16);
    expect(paint(.5, true).wave!.cell).toBeLessThan(-100);
  });
});
