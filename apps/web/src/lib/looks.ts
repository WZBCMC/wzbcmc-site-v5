import type { Sky } from './sky';

/**
 * 沙盘的几种光线。颜色都是线性空间的强度，由 scripts/model.ts 乘到烘焙好的光照上。
 * sun 阳光、sky 天光、fill 到处都有的底光、lamp 夜里的窗灯、clay 白膜本身的颜色。
 */
export type Rgb = readonly [number, number, number];
export interface Look { readonly sun: Rgb; readonly sky: Rgb; readonly fill: Rgb; readonly lamp: Rgb; readonly clay: Rgb; readonly exposure: number; /** 模型落在桌面上的影子有多深 */ readonly shadow: number }

export const looks = {
  /** 沙盘默认：像摆在窗边的石膏模型 */
  clay: { sun: [1.5, 1.42, 1.27], sky: [.84, .86, .96], fill: [.22, .21, .25], lamp: [0, 0, 0], clay: [.88, .87, .89], exposure: .84, shadow: .42 },
  dusk: { sun: [2.5, 1.42, .72], sky: [.76, .6, .68], fill: [.14, .1, .11], lamp: [.8, .4, .14], clay: [.88, .87, .89], exposure: .95, shadow: .5 },
  night: { sun: [.09, .095, .2], sky: [.1, .092, .225], fill: [.011, .008, .022], lamp: [3.3, 1.72, .62], clay: [.88, .87, .89], exposure: 1.2, shadow: .6 },
  rain: { sun: [.34, .38, .44], sky: [.86, .96, 1.1], fill: [.1, .11, .14], lamp: [.9, .5, .2], clay: [.86, .87, .9], exposure: .92, shadow: .3 },
  /** 夜里染回原色：月光比白膜那时亮一档，草地和跑道才看得见；窗灯收一点，红砖楼不会烧成一片橙色 */
  moon: { sun: [.34, .36, .58], sky: [.33, .34, .6], fill: [.045, .04, .075], lamp: [2.5, 1.36, .52], clay: [.88, .87, .89], exposure: 1.2, shadow: .6 },
  /** 雨天染回原色：云层很厚，但天光是散开的，颜色不发闷 */
  overcast: { sun: [.62, .67, .74], sky: [1.16, 1.27, 1.42], fill: [.14, .15, .18], lamp: [.9, .5, .2], clay: [.86, .87, .9], exposure: .96, shadow: .3 },
  /** 平面图与上色时：正午的日光 */
  noon: { sun: [2.35, 2.12, 1.76], sky: [.86, .94, 1.14], fill: [.14, .13, .16], lamp: [0, 0, 0], clay: [.88, .87, .89], exposure: .95, shadow: .42 }
} as const satisfies Record<string, Look>;
export type LookId = keyof typeof looks;

/** 每种天色用哪种光线：clay 是白膜时，lit 是染上原色以后。首页开场和校园沙盘共用 */
export const skyLooks: Readonly<Record<Sky, { readonly clay: Look; readonly lit: Look }>> = {
  day: { clay: looks.clay, lit: looks.noon }, dusk: { clay: looks.dusk, lit: looks.dusk },
  night: { clay: looks.night, lit: looks.moon }, rain: { clay: looks.rain, lit: looks.overcast }
};

const mix3 = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const mixLook = (a: Look, b: Look, t: number): Look => t <= 0 ? a : t >= 1 ? b : {
  sun: mix3(a.sun, b.sun, t), sky: mix3(a.sky, b.sky, t), fill: mix3(a.fill, b.fill, t), lamp: mix3(a.lamp, b.lamp, t), clay: mix3(a.clay, b.clay, t),
  exposure: a.exposure + (b.exposure - a.exposure) * t, shadow: a.shadow + (b.shadow - a.shadow) * t
};
