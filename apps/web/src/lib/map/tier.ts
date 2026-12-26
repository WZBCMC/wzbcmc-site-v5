/** 按设备给 3D 地图定档：高清块最多占多少显存、画面多细、开几个后台线程 */
export interface Device { readonly touch: boolean; readonly memory?: number; readonly cores?: number; readonly width: number; readonly density: number; readonly saveData?: boolean }
export interface Tier { readonly name: 'weak' | 'phone' | 'desktop'; /** 字节 */ readonly budget: number; readonly density: number; readonly workers: number; readonly smooth: boolean; /** 高清块装到多远（格） */ readonly reach: number }
const MIB = 2 ** 20;
const tiers = {
  weak: { name: 'weak', budget: 12 * MIB, density: 1.5, workers: 1, smooth: false, reach: 120 },
  phone: { name: 'phone', budget: 24 * MIB, density: 2, workers: 2, smooth: true, reach: 180 },
  desktop: { name: 'desktop', budget: 64 * MIB, density: 2, workers: 3, smooth: true, reach: 280 }
} as const satisfies Record<string, Tier>;
/** 网址里写 ?pool=16 可以手动指定（MiB），排查卡顿时用 */
export function tierFor(device: Device, search = '', drops = 0): Tier {
  const { touch, memory = 8, cores = 8, saveData } = device, weak = saveData || memory <= 3 || cores <= 3;
  const names = ['desktop', 'phone', 'weak'] as const, first = weak ? 2 : touch ? 1 : 0; // 显卡掉线过就降一档再开
  const tier = tiers[names[Math.min(2, first + drops)]!], asked = Number(new URLSearchParams(search).get('pool'));
  return { ...tier, density: Math.min(device.density || 1, tier.density), workers: Math.max(1, Math.min(tier.workers, cores - 1)), budget: asked >= 4 && asked <= 256 ? asked * MIB : tier.budget };
}
export const thisDevice = (): Device => {
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  return { touch: matchMedia('(pointer: coarse)').matches, ...(nav.deviceMemory && { memory: nav.deviceMemory }), cores: nav.hardwareConcurrency || 4, width: innerWidth, density: devicePixelRatio, saveData: nav.connection?.saveData === true };
};
