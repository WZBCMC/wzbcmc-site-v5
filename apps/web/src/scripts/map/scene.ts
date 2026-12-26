/** 2D 和 3D 两种画面对外的样子。页面（app.ts）只跟这个打交道，换画面时不用管里面怎么画 */
import type { Vec3 } from '../../lib/camera';
import type { MapPack } from '../../lib/map/data';
import type { MapSpot, MapView } from '../../lib/map/link';
import type { MapItem } from '../../lib/map/places';
import type { Inset } from '../../lib/map/plane';
import type { Sky } from '../../lib/sky';

export interface SceneHost {
  readonly frame: HTMLElement; readonly pack: MapPack;
  /** 四边被面板占掉多少，取景时让开 */ inset(): Inset;
  /** 抽屉正被手指拖着：先别跟着挪画面 */ still(): boolean;
  readonly reduced: boolean; readonly saveData: boolean;
  /** 画面动了：名称牌、罗盘跟着走 */ onMove(): void;
  /** 点了一下：点中了哪一处，或者空地 */ onPick(id: string | undefined): void;
  /** 能看了 */ onReady(): void;
  /** 显卡掉线，画面没了 */ onLost(): void;
  /** 清单里有斜视图，图却取不到：改画俯视图 */ onBroken(): void;
}
/** 去哪里：一处地点（near = 凑近看），或者路线上的第几站，或者网址里写的机位；都没有就是全景 */
export interface Goal { readonly item?: MapItem | undefined; readonly near?: boolean; readonly stop?: number | undefined; readonly spot?: MapSpot }
export interface MapScene {
  readonly view: MapView;
  /** 2D 斜视图固定的朝向和俯角，换到 3D 时带过去 */ readonly lean?: { readonly heading: number; readonly el: number };
  /** 2D 放大到一格多少像素以上，才把合称换成一栋一栋的楼名 */ brink?(): number;
  go(goal: Goal, now?: boolean): void;
  /** 现在的位置，用来写网址、换到另一种地图 */ where(): MapSpot;
  /** 地图上一点画在屏幕哪里；看不见返回 null */ at(point: Vec3): { readonly x: number; readonly y: number; readonly far: number; /** 被楼挡住了 */ readonly behind?: boolean } | null;
  zoom(step: number): void;
  /** 朝哪边看（0 = 正北）；2D 不能转 */ heading(): number;
  turn(by: number): void;
  move(x: number, y: number): void;
  /** 3D：单指或左键拖动时是转着看，还是移动 */ drag(kind: 'turn' | 'move'): void;
  /** 3D：绕着现在看的地方慢慢转 */ spin(on: boolean): boolean;
  sky(id: Sky, now?: boolean): void;
  /** 画出游览路线，走到第几站；undefined 收起 */ walk(stop: number | undefined): void;
  mark(id: string | undefined): void;
  resize(): void; close(): void;
}
