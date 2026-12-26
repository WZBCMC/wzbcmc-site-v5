// 022: user-confirmed public directory; no roster, credentials or invented telemetry.
export interface ConnectionRoute { id: string; label: string; address: string }
export interface GameServer { id: string; name: string; description: string; routes: readonly ConnectionRoute[] }
export const servers: readonly GameServer[] = [
  { id: 'modded', name: '模组服', description: '同一个模组服务器，两条连接线路。请使用管理员提供的整合包。', routes: [
    { id: 'line-1', label: '线路一', address: 'mc.wzbcmc.cn' },
    { id: 'line-2', label: '线路二', address: 'mc-2.wzbcmc.cn' }
  ] },
  { id: 'build', name: '复建服', description: '温州商学院校园复建与建筑创作。版本和准入请向管理员确认。', routes: [
    { id: 'primary', label: '连接地址', address: 'build.wzbcmc.cn' }
  ] }
] as const;
/** 读出来的线路名：「线路一地址」「连接地址」，不会念成「连接地址地址」 */
export const routeName = (route: ConnectionRoute): string => route.label.endsWith('地址') ? route.label : `${route.label}地址`;
// 地图与官网同站部署（/campus-maps/2d|3d），不设 map./3dmap. 子域名，故此处不再提供地图链接。
export const serviceLinks = {
  skin: 'https://skin.wzbcmc.cn/',
  qqGroup: '788564340',
  email: 'wzbcminecraftclub@163.com'
} as const;
