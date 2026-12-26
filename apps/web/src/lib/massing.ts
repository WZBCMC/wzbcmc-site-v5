/**
 * 楼体登记表：模型上每一块楼体占哪里，没有名称的也算。
 * 只给画模型、判断点中了谁的脚本用（沙盘、首页开场、两种地图）；页面、组件和其他脚本要楼名，一律用 buildings.ts 的 namedBuildings。
 * 单独放一个文件，没有名称的楼体才不会跟着楼名表进到每一页的脚本里。
 */
import { namedBuildings, type Building } from './buildings';

export interface Mass extends Building {
  /**
   * true = 只留楼体。白膜、平面图里照样有这一块，染色时也跟着染；
   * 但没有名称和标签，指上去不亮、点不了，键盘和读屏也碰不到。它照样挡住后面的楼，点它不会点中背后那栋。
   */
  readonly hidden?: boolean;
}
const nameless: Mass = { no: 12, name: '', box: [114, 170, -199, -166], height: 70, hidden: true };

/** 全部楼体，按编号排 */
export const buildings: readonly Mass[] = [...namedBuildings, nameless].sort((a, b) => a.no - b.no);
