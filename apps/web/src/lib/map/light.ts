/**
 * 3D 地图四种天色的光（线性值，不是网页颜色；网页颜色在 lib/sky.ts）。
 * 影子是烘焙好的一份：太阳在西北，四种天色共用，换的是光的颜色、强弱和倾角。
 */
import type { Vec3 } from '../camera';
import type { Sky } from '../sky';

export interface Light {
  /** 太阳（夜里是月亮）从哪边来、多亮 */ readonly way: Vec3; readonly sun: Vec3;
  /** 朝天、朝地的环境光 */ readonly sky: Vec3; readonly bounce: Vec3;
  /** 灯光的颜色；灯照得多远：越大越集中在灯边上 */ readonly lamp: Vec3; readonly tight: number;
  /** 天顶、地平线（也是远处的雾）、太阳周围的光 */ readonly zenith: Vec3; readonly horizon: Vec3; readonly halo: Vec3;
  /** 雾多浓 */ readonly haze: number; /** 窗灯亮起几成 */ readonly windows: number; /** 灯自己多亮 */ readonly glow: number; /** 地面多湿 */ readonly wet: number; readonly stars: number;
  /** 沙盘底下的桌面、四周透上来的光 */ readonly table: Vec3; readonly rim: Vec3; /** 云有多厚、贴着地面的薄雾有多浓 */ readonly cloud: number; readonly dew: number;
}
export const lights: Readonly<Record<Sky, Light>> = {
  day: { way: [-.53, .66, -.53], sun: [2.12, 1.8, 1.36], sky: [.44, .6, .96], bounce: [.36, .33, .34], lamp: [.42, .27, .13], tight: 2, zenith: [.1, .27, .74], horizon: [.6, .74, .95], halo: [.56, .44, .26], haze: 1 / 6400, windows: 0, glow: .25, wet: 0, stars: 0, table: [.41, .42, .6], rim: [.17, .13, .32], cloud: .62, dew: .2 },
  dusk: { way: [-.72, .42, -.55], sun: [3.1, 1.32, .46], sky: [.34, .32, .66], bounce: [.32, .19, .24], lamp: [1.35, .68, .22], tight: 2.2, zenith: [.12, .12, .4], horizon: [1.02, .5, .3], halo: [1.6, .62, .16], haze: 1 / 4200, windows: .5, glow: 1.6, wet: 0, stars: .12, table: [.5, .28, .25], rim: [.46, .19, .07], cloud: .55, dew: .36 },
  night: { way: [-.53, .66, -.53], sun: [.15, .2, .42], sky: [.055, .078, .21], bounce: [.045, .036, .085], lamp: [2.1, 1.12, .4], tight: 2.35, zenith: [.005, .008, .04], horizon: [.036, .032, .1], halo: [.05, .055, .1], haze: 1 / 4200, windows: .94, glow: 4, wet: 0, stars: 1, table: [.017, .015, .046], rim: [.066, .036, .03], cloud: .2, dew: .2 },
  rain: { way: [-.3, .9, -.3], sun: [.13, .15, .17], sky: [.42, .52, .68], bounce: [.19, .22, .28], lamp: [1.5, .86, .36], tight: 2.1, zenith: [.13, .17, .25], horizon: [.27, .34, .44], halo: [0, 0, 0], haze: 1 / 3300, windows: .6, glow: 1.9, wet: 1, stars: 0, table: [.13, .175, .255], rim: [.06, .09, .15], cloud: .9, dew: .7 }
};
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
export const mixLight = (from: Light, to: Light, t: number): Light => t <= 0 ? from : t >= 1 ? to
  : Object.fromEntries(Object.entries(from).map(([key, value]) => { const other = to[key as keyof Light]; return [key, typeof value === 'number' ? mix(value, other as number, t) : (value as Vec3).map((v, k) => mix(v, (other as Vec3)[k]!, t))]; })) as unknown as Light;
