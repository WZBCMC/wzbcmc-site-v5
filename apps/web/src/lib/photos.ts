/**
 * 站内校园实景照片登记表。原图是社团在复建校园里的截图，导出后放在 /assets/photos/。
 * 每张都有 480 / 960 / 1280 / 原尺寸四档（原图不到 1600 宽的没有 1280 那一档），同一张的长宽比一致，可以直接用于 srcset。
 * 1280 是给三倍屏手机的：满宽的照片要 1170 像素，没有这一档就会去下整张 1920。
 * 网址带内容指纹，构建时算（见 stamp.ts），所以这份表只给页面和组件用，浏览器里的脚本不要引用。
 */
import { namedBuildings, placeNames as names } from './buildings';
import { stamped } from './stamp';

export interface Photo {
  readonly src: string;
  readonly width: number;
  readonly height: number;
  readonly small: string;
  readonly thumb: string;
  readonly mid?: string;
  readonly alt: string;
}

const photo = (id: string, width: number, height: number, alt: string, src = `/assets/photos/${id}.webp`, base = `/assets/photos/${id}`): Photo => ({
  src: stamped(src), width, height, alt, small: stamped(`${base}-960.webp`), thumb: stamped(`${base}-480.webp`), ...(width >= 1600 && { mid: stamped(`${base}-1280.webp`) })
});

const building = (no: number): string => namedBuildings.find((item) => item.no === no)!.name;

export const photos = {
  roofsign: photo('roofsign', 1420, 760, `${names.sign}，屋顶立着「温州商学院」五个大字`),
  channel: photo('channel', 1920, 1121, '水渠居中，两侧是红绿相间的行道树，阳光落在水面上'),
  sunset: photo('sunset', 1920, 1121, `日落时分的${names.track}，阳光从看台背后照过来`),
  tower: photo('tower', 1920, 1121, `金色光线里的${names.pink}，从路口望过去`),
  avenue: photo('avenue', 1920, 1027, '宽阔的石板大道向远处延伸，右侧是红砖楼'),
  stand: photo('stand', 1920, 1027, `从${names.track}中央看向彩色看台，头顶是大片蓝天`),
  redleaf: photo('redleaf', 1920, 1027, `${names.white}之间的几棵红叶树`),
  aerial: photo('aerial', 1920, 1027, `从高空俯瞰温州商学院校园复建：蓝色的${names.courts}与${names.redwhite}`),
  redwhite: photo('redwhite', 1500, 800, `蓝天下的${names.redwhite}，外墙是红白斜纹`),
  rainplaza: photo('rainplaza', 1920, 1027, '雨中的高楼与积水广场'),
  rainroad: photo('rainroad', 1920, 1027, '雨中的道路，路面映出灰白的天光'),
  // 下面几张沿用站内已有的 1800px 文件，只补了小尺寸
  plaza: photo('plaza', 1800, 963, `穿过修剪整齐的绿篱，望向${names.plaza}`, '/assets/campus-court.webp'),
  pool: photo('pool', 1800, 963, '温州商学院校园复建中的水渠西端：方形水池，两排行道树向远处收拢', '/assets/campus-walk.webp'),
  overlook: photo('overlook', 1800, 963, '从高处看温州商学院校园复建：广场、花坛与红砖楼群', '/assets/campus-wide.webp'),
  waterlow: photo('waterlow', 1800, 963, '低角度贴近水面，倒影里是云和行道树', '/assets/campus-water.webp'),
  room: photo('room', 1800, 963, '室内书桌走廊，两排木质书桌相对，尽头是明亮的窗', '/assets/campus-room.webp'),
  // 2025-12-25 社团录的实景视频里取的一帧（scripts/sky-photos.mjs photo）
  nightdorm: photo('nightdorm', 1920, 1121, '夜里的宿舍楼群，中间那栋亮满暖黄的窗，天上有星星'),
  nightchannel: photo('nightchannel', 1920, 1121, `夜里的${names.channel}，月光照在石板上，水渠伸向远处`),
  canteen: photo('canteen', 1920, 1121, `${building(5)}的屋顶，蓝白格子的地面，远处是${names.redwhite}`),
  luoshan: photo('luoshan', 1920, 1121, '三栋红色高楼，中间是红绿相间的树和小广场')
} as const satisfies Record<string, Photo>;

export type PhotoId = keyof typeof photos;

export const srcset = (id: PhotoId): string => {
  const p: Photo = photos[id];
  return `${p.thumb} 480w, ${p.small} 960w, ${p.mid ? `${p.mid} 1280w, ` : ''}${p.src} ${p.width}w`;
};
