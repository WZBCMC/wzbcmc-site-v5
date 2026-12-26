/**
 * 四种天色：白天、傍晚、晴夜、雨天。平时由时间和天气决定，首页另有一排手动按钮（components/SkyDemo.astro）。全站都用这一份：
 * 颜色（skyTheme）、首屏素材（skyMedia）、写进 <head> 的两小段（skyStyle、skyBoot）都在这里，别处不再另写。
 *
 * 1. 打开页面的第一帧按北京时间定：日落前后半小时是傍晚，日出到日落是白天，其余是晴夜。
 *    clockSky 会原样写进 <head>，所以它不能引用函数外面的任何东西。
 * 2. 接通接口的构建，首页再问一次 /api/v1/weather，回答有效才平滑换过去，下雨就换成雨天。
 *    取不到、超时、数据过期都不出声，继续用时间推算的结果。
 * 3. 换到别的页面时沿用现在的天色（SKY_KEY，只记在这个标签页里），不会一页白天、一页晚上。
 * 4. 验收时可以在网址后面加 ?sky=day / dusk / night / rain 固定成某一种，首屏的天色按钮改的也是它。
 */
import { placeNames as names } from './buildings';
import { heroCrop } from './camera';

export const skyIds = ['day', 'dusk', 'night', 'rain'] as const;
export type Sky = (typeof skyIds)[number];
export const isSky = (value: unknown): value is Sky => skyIds.some((id) => id === value);

/** 记住天色用的名字。内容像「rain 1766630000000」：天色、定下来的时刻；手动指定的后面多一个叹号，不会过期 */
export const SKY_KEY = 'wzbc-sky', SKY_KEEPS = 40 * 60_000;
/** 读出这个标签页里记着的天色；没有、过期、读不了都返回 null。<head> 里的 skyBoot 用同一条规则 */
export const readSky = (now = Date.now()): { readonly sky: Sky; readonly at: number; readonly fixed: boolean } | null => {
  try {
    const [, sky, time, fixed] = /^(\w+) (\d+)( !)?$/.exec(sessionStorage.getItem(SKY_KEY) ?? '') ?? [], at = Number(time);
    return isSky(sky) && (fixed || Math.abs(now - at) <= SKY_KEEPS) ? { sky, at, fixed: !!fixed } : null;
  } catch { return null; }
};

/**
 * 每种天色的颜色。名字就是样式里的 --名字，样式表里只引用，不再写第二遍。
 * 白天、傍晚、雨天共用一套亮底，只微调纸色、阴影和强调色；晴夜是全站统一的深靛暗底。
 * 实景照片从不加滤镜，换的只是照片周围的纸。字和底的对比度由 tests/palette.test.ts 逐对检查（至少 4.5）。
 */
const light = {
  /* 浏览器顶栏 */ bar: '#2c4f97',
  /* 页面底、浅色块、浅色块悬停、卡片 */ bg: '#ffffff', bg2: '#f4f0f8', bg3: '#e6dcf0', card: '#ffffff',
  /* 正文、次要文字、占位文字 */ tx: '#1c0f2e', tx2: '#4a3d5c', tx3: '#6d5f7d',
  /* 分割线、输入框边 */ rule: '#e4dfea', edge: '#8d7f9e',
  /* 强调字；实底按钮和标签 */ accent: '#601986', cta: '#601986', 'cta-hover': '#491166', 'cta-tx': '#ffffff',
  /* 深色块，以及深色块上的次要文字和按钮 */ dark: '#1c0f2e', 'dark-tx2': '#ddd0ea', 'dark-cta': '#ffffff', 'dark-cta-tx': '#491166', 'dark-cta-hover': '#f0e6f8',
  /* 成功、出错 */ good: '#0a6b36', bad: '#a4180f', /* 信号格：空的、在线、过期 */ 'signal-base': '#1c0f2e33', 'signal-on': '#0d7a3e', 'signal-old': '#a35a00',
  /* 卡片的影子 */ shade: '#4a3270',
  /* 普通玻璃：滑过照片以后的导航 */ glass: '#ffffff94', 'glass-solid': '#ffffffd9', 'glass-tx': '#1c0f2e', 'glass-tx2': '#33254a', 'glass-line': '#1c0f2e2b', chip: '#ffffffa8',
  /* 压在大照片上的玻璃，永远是深底白字 */ 'photo-glass': '#1b113f73', 'photo-solid': '#1b113fe6',
  /* 照片上的「加入社团」：描边、字、悬停底、悬停字 */ 'join-line': '#ffffffb8', 'join-tx': '#ffffff', 'join-on': '#eadff5', 'join-on-tx': '#3d0f58',
  /* 导航下拉 */ drop: '#ffffff', 'drop-tx': '#1c0f2e', 'drop-tx2': '#4a3d5c', 'drop-on': '#f4f0f8',
  /* 首屏主按钮：染色玻璃（紫色不到五成、琥珀三成，背后的操场和天空要透得出来）、悬停、字、亮边 */ main: '#6019867d', 'main-hover': '#6d219691', 'main-tx': '#ffffff', 'main-edge': '#f3e2ffb3', /* 玻璃里透上来的光、按钮外面的一圈光 */ 'main-lit': '#c97dff8c', 'main-halo': '#8a35c98c',
  /* 沙盘桌面；画册的纸、另一种纸、正文、次要文字、细线 */ table: '#e7e2ef', paper: '#faf8f3', paper2: '#f1ecf2', 'paper-tx': '#221c26', 'paper-tx2': '#5a5261', hair: '#60198659',
  /* 沙盘上的楼名、标记的针 */ tag: '#ffffff', 'tag-tx': '#1c0f2e', pin: '#1c0f2e',
  /* 照片上的深色板、地图到「三步」之间的接缝 */ slab: '#1b113fe0', seam: '#150c31',
  /* 地图页的浮层：染了天光的液态玻璃、亮边、透上来的光、落下的影子 */ 'map-glass': '#f1e9ffb8', 'map-rim': '#ffffffe6', 'map-glow': '#a77bff5c', 'map-cast': '#2a1458',
  /* 照片还没到时先垫的颜色 */ 'photo-base': '#3566ad'
} as const;
type Token = keyof typeof light;
/** 晴夜要把每一项都写全，少一项类型检查就过不去 */
const dark: Readonly<Record<Token, string>> = {
  bar: '#120a1c',
  bg: '#120a1c', bg2: '#1f1333', bg3: '#33234f', card: '#1a102b',
  tx: '#f5eefb', tx2: '#cbbddd', tx3: '#a898bd',
  rule: '#ffffff24', edge: '#8d7fa6',
  accent: '#ffc56b', cta: '#ffc56b', 'cta-hover': '#ffd38c', 'cta-tx': '#241203',
  dark: '#2a1b45', 'dark-tx2': '#d3c5e6', 'dark-cta': '#ffc56b', 'dark-cta-tx': '#241203', 'dark-cta-hover': '#ffd38c',
  good: '#8fe3b0', bad: '#ffb3ac', 'signal-base': '#ffffff3d', 'signal-on': '#5fe39a', 'signal-old': '#ffbe5c',
  shade: '#000000',
  glass: '#1a0f2bb8', 'glass-solid': '#1c1130e6', 'glass-tx': '#f5eefb', 'glass-tx2': '#d9cde8', 'glass-line': '#ffffff2e', chip: '#ffffff26',
  'photo-glass': '#1a0f2bb8', 'photo-solid': '#1c1130e6',
  'join-line': '#ffc56bd9', 'join-tx': '#ffd999', 'join-on': '#ffd38c', 'join-on-tx': '#241203',
  drop: '#1e1333', 'drop-tx': '#f5eefb', 'drop-tx2': '#cbbddd', 'drop-on': '#ffffff24',
  main: '#ff962e52', 'main-hover': '#ff9d2e57', 'main-tx': '#fff6e0', 'main-edge': '#ffe2a8cc', 'main-lit': '#ffc45ccc', 'main-halo': '#ffa52e99',
  table: '#170e26', paper: '#221631', paper2: '#2a1c3d', 'paper-tx': '#f1e8f8', 'paper-tx2': '#cbbddd', hair: '#ffffff38',
  tag: '#f5eefb', 'tag-tx': '#1c0f2e', pin: '#ffc56b',
  slab: '#1c1130e6', seam: '#120a1c',
  /* 晴夜的亮边是暖琥珀色 */ 'map-glass': '#1c1038bf', 'map-rim': '#ffd08a8c', 'map-glow': '#ff9d3a47', 'map-cast': '#04010d',
  'photo-base': '#0f0a18'
};
export const skyTheme: Readonly<Record<Sky, { readonly scheme: 'light' | 'dark'; readonly colours: Readonly<Partial<Record<Token, string>>> }>> = {
  day: { scheme: 'light', colours: light },
  /* 夕阳照在暖黄的纸上 */
  dusk: { scheme: 'light', colours: {
    bar: '#6b4630', bg: '#fff8ee', bg2: '#fbe9d2', bg3: '#f5dabb', card: '#fffdf9', tx: '#2a1420', tx2: '#5b4034', tx3: '#7a5c4d', rule: '#ecd4b8', edge: '#a08069', accent: '#963a0e', shade: '#6b4630',
    glass: '#fff0dca6', 'glass-solid': '#fff5e8e0', 'glass-tx': '#2a1420', 'glass-tx2': '#4b2f22', 'glass-line': '#4a1f0f33', chip: '#fffaf2b3', 'photo-glass': '#2b142f85', 'photo-solid': '#2b142fe6', 'drop-on': '#fbe9d2',
    table: '#efd8bc', paper: '#fdf4e6', paper2: '#f7e8d3', 'paper-tx2': '#5b4a3c', hair: '#963a0e59', slab: '#2b142fe0', seam: '#24122a', 'map-glass': '#fff0ddb8', 'map-rim': '#fff1d6e6', 'map-glow': '#ff8a3d66', 'map-cast': '#4a1c12', 'photo-base': '#6a5a4c'
  } },
  /* 阴雨天的冷灰纸 */
  rain: { scheme: 'light', colours: {
    bar: '#39424f', bg: '#f6f8fa', bg2: '#e7ebf0', bg3: '#d6dde6', tx: '#17212f', tx2: '#414d5f', tx3: '#5a6678', rule: '#d3dae3', edge: '#7d899b', accent: '#4b2c80', shade: '#2f3b52',
    glass: '#f0f4f8a6', 'glass-solid': '#f3f6f9e0', 'glass-tx': '#17212f', 'glass-tx2': '#36424f', 'glass-line': '#17212f2b', chip: '#ffffffb3', 'photo-glass': '#1a2038a3', 'photo-solid': '#1a2038eb', 'drop-on': '#e7ebf0',
    table: '#d3dae3', paper: '#f2f4f6', paper2: '#e6eaef', 'paper-tx': '#1d2530', 'paper-tx2': '#4c5666', hair: '#4b2c8059', slab: '#1a2038e0', seam: '#161c30', 'map-glass': '#e3ebf5b8', 'map-rim': '#ffffffd1', 'map-glow': '#6f97cf66', 'map-cast': '#131d2e', 'photo-base': '#3d4553'
  } },
  night: { scheme: 'dark', colours: dark }
};
/** 某种天色下全部颜色的最终值：亮底的三种先垫白天那套 */
export const coloursOf = (sky: Sky): Readonly<Record<Token, string>> => ({ ...light, ...skyTheme[sky].colours });

/** 温州瓯海当天的日出日落，按天文公式算，误差一两分钟；规则与后端的 state 一致 */
export function clockSky(now: number): 'day' | 'dusk' | 'night' {
  const rad = Math.PI / 180, latitude = 27.92 * rad, longitude = 120.7, zone = 288e5, day = 864e5;
  const noon = Math.floor((now + zone) / day) * day - zone + day / 2; // 北京时间当天正午
  const d = noon / day - 10957.5, g = (357.529 + .98560028 * d) * rad, q = 280.459 + .98564736 * d;
  const sun = (q + 1.915 * Math.sin(g) + .02 * Math.sin(2 * g)) * rad, tilt = 23.439 * rad;
  const lean = Math.asin(Math.sin(tilt) * Math.sin(sun));
  const drift = ((q - Math.atan2(Math.cos(tilt) * Math.sin(sun), Math.cos(sun)) / rad) % 360 + 540) % 360 - 180;
  const middle = noon + (120 - longitude - drift) * 24e4;
  const half = Math.acos((Math.sin(-.833 * rad) - Math.sin(latitude) * Math.sin(lean)) / (Math.cos(latitude) * Math.cos(lean))) / rad * 24e4;
  const set = middle + half;
  if (Math.abs(now - set) <= 18e5) return 'dusk';
  return now >= middle - half && now < set ? 'day' : 'night';
}

/** 接口的回答能不能用：要是真观测、没过期、状态认得。其余一律返回 null，页面照旧。 */
export const weatherSky = (value: unknown): Sky | null => {
  const answer = value as { state?: unknown; source?: unknown; stale?: unknown; observed_at?: unknown } | null;
  if (!answer || typeof answer !== 'object' || answer.source !== 'open-meteo' || answer.stale !== false || !isSky(answer.state)) return null;
  return typeof answer.observed_at === 'string' && Number.isFinite(Date.parse(answer.observed_at)) ? answer.state : null;
};

export interface Still { readonly src: string; readonly width: number; readonly height: number }
export interface Clip { readonly src: string; readonly type: 'video/webm' | 'video/mp4' }
export interface SkyMedia {
  /** 静态图，也是视频的封面。首帧永远先显示它，不会黑屏 */
  readonly poster: { readonly wide: Still; readonly narrow: Still };
  readonly alt: string;
  /**
   * field = 和白天同一机位（站在操场上看体育馆）。照片会按大楼的位置摆放，往下滑时能一块一块化成白膜。
   * free  = 其他地点，铺满首屏，往下滑时整幅淡出。
   */
  readonly camera: 'field' | 'free';
  /** 循环视频，可以不填。填了就会在封面上淡入；浏览器按先后挑第一个能播的 */
  readonly video?: { readonly wide: readonly Clip[]; readonly narrow?: readonly Clip[] };
  /**
   * 要不要由网页在素材上面画雨（scripts/rain.ts：细雨丝加地面的淡水圈）。
   * none = 不画。晴天、傍晚、晴夜，以及画面里本来就有雨的素材都用它，不给大晴天硬贴雨丝。
   * rain = 画。只给「阴雨天光影、湿地反光，但游戏里关掉了雨滴」的底图或视频用。
   */
  readonly weatherOverlay: 'none' | 'rain';
  /** 画雨时，湿地面在画面里从多高到多高（0 是顶边，1 是底边），水圈只落在这一段。默认 [.76, 1] */
  readonly ground?: readonly [number, number];
  /**
   * 晴夜跟着鼠标走的那圈灯光里露出来的画面：同一张封面提亮的版本，尺寸和封面一样。
   * 换夜景封面时要一起换；没有就删掉这一项，灯圈不出现，其他照旧。
   */
  readonly glow?: { readonly wide: Still; readonly narrow: Still };
}

/**
 * 首屏素材登记表：换照片、加视频、开网页端的雨都只改这里。拍摄说明全文在 docs/HERO-MEDIA.md。
 *
 * 【四套素材】白天、傍晚、晴夜、阴雨湿地。雨天开着湿地反光，但关掉游戏里的雨滴和溅落粒子，
 *   那一条的 weatherOverlay 写 'rain'，雨由网页来画：视频压缩不糊，循环接缝也不会跳。
 * 【放视频】文件放进 public/assets/sky/video/，再把下面注释里的 video 一行打开。例如白天：
 *   video: {
 *     wide:   [{ src: '/assets/sky/video/day.webm', type: 'video/webm' }, { src: '/assets/sky/video/day.mp4', type: 'video/mp4' }],
 *     narrow: [{ src: '/assets/sky/video/day-m.mp4', type: 'video/mp4' }]
 *   }
 * 【机位】四种天色用同一机位效果最好。在复建服里站到这里，视场角设为 65，关掉手持物品和界面：
 *   /tp @s 160.78 -50.34 -570.15 -129.84 -6.21
 * 【构图】先按 2560×1494 录原幅。电脑版取左边 1984×1494，手机版取从左 874 像素起的 1002×1494，
 *   这样和封面逐像素对齐，淡入时不会跳。其他地点的素材（camera: 'free'）用 1920×1080 以上的横幅即可。
 * 【格式】MP4 用 H.264（yuv420p，faststart），WebM 用 VP9 或 AV1；24 或 30 帧；不要音轨。
 * 【长度】6 到 12 秒，首尾接得上，镜头不动，只让云、树叶、旗子、雨和灯光动。
 * 【大小】电脑版每个 4 MB 以内，手机版 1.5 MB 以内。封面要用视频的第一帧。
 * 【换静态图】node scripts/sky-photos.mjs <天色> <截图> 会按上面的构图裁好、压好，并打印要贴到这里的几行。
 * 【自动停在封面】访客开了「减少动态效果」或省流量、网络太慢、文件取不到、浏览器不能播时，不放视频。
 */
export const skyMedia: Readonly<Record<Sky, SkyMedia>> = {
  day: {
    camera: 'field', weatherOverlay: 'none',
    alt: `晴天的${names.track}，对面是红砖与白色竖条相间的${names.sign}，屋顶立着「温州商学院」五个大字`,
    poster: { wide: { src: '/assets/sky/day.webp', width: 1985, height: 1494 }, narrow: { src: '/assets/sky/day-m.webp', width: 1002, height: 1494 } }
    // video: { wide: [{ src: '/assets/sky/video/day.mp4', type: 'video/mp4' }] }
  },
  dusk: {
    camera: 'field', weatherOverlay: 'none',
    alt: '傍晚的同一位置，光线转为金色，草地落下长长的影子',
    poster: { wide: { src: '/assets/sky/dusk.webp', width: 1985, height: 1494 }, narrow: { src: '/assets/sky/dusk-m.webp', width: 1002, height: 1494 } }
    // video: { wide: [{ src: '/assets/sky/video/dusk.mp4', type: 'video/mp4' }] }
  },
  // 晴夜、雨天取自 2025-12-25 社团录的同机位视频。试过循环播放：6 秒里最多 3% 的像素看得出变化，还会挡掉跟着鼠标走的灯光，所以只用静图
  night: {
    camera: 'field', weatherOverlay: 'none',
    alt: `晴夜的同一位置，${names.sign}屋顶「温州商学院」五个大字亮着暖金色的灯，天上满是星星`,
    poster: { wide: { src: '/assets/sky/night.webp', width: 1985, height: 1494 }, narrow: { src: '/assets/sky/night-m.webp', width: 1002, height: 1494 } },
    glow: { wide: { src: '/assets/sky/night-glow.webp', width: 1985, height: 1494 }, narrow: { src: '/assets/sky/night-glow-m.webp', width: 1002, height: 1494 } }
  },
  // 录的时候关掉了游戏里的雨滴，雨丝和水圈由网页来画
  rain: {
    camera: 'field', weatherOverlay: 'rain', ground: [.66, 1],
    alt: `阴雨天的同一位置，${names.track}积了一层水，映着${names.sign}和灰白的天`,
    poster: { wide: { src: '/assets/sky/rain.webp', width: 1985, height: 1494 }, narrow: { src: '/assets/sky/rain-m.webp', width: 1002, height: 1494 } }
  }
};

/** 窄长屏幕换用裁好的版本，只下载画面里看得到的部分。图片标签、首屏排版和白膜的机位都用这一条，改一处就够 */
export const narrowScreen = '(max-width: 600px) and (max-aspect-ratio: 7/10)';

/**
 * 写进 <head> 的颜色：四种天色各一段，跟着 <html data-sky> 走。没有脚本时就是白天。
 * --turn-at 是首页导航从深色玻璃换成普通样子的位置（全程的几成）：同机位的照片化得慢，其他机位的照片早早就沉下去了。
 * 手机版照片在整幅画面里从哪里起、占多宽（--crop-l、--crop-w，0 到 1）也从机位登记（lib/camera.ts 的 heroCrop）算出来，和白膜用同一份。
 */
export const skyStyle = (): string => {
  const block = (sky: Sky): string => `color-scheme:${skyTheme[sky].scheme};--turn-at:${skyMedia[sky].camera === 'field' ? .39 : .15};${Object.entries(skyTheme[sky].colours).map(([name, value]) => `--${name}:${value}`).join(';')}`;
  const { wide, narrow } = heroCrop, part = (value: number): string => (value / wide.width).toFixed(6);
  return `:root{--crop-l:0;--crop-w:1;${block('day')}}${skyIds.filter((id) => id !== 'day').map((id) => `:root[data-sky="${id}"]{${block(id)}}`).join('')}@media ${narrowScreen}{:root{--crop-l:${part(narrow.left - wide.left)};--crop-w:${part(narrow.width)}}}`;
};

/**
 * 写进 <head> 的一小段脚本，每个页面都有：第一帧之前定下天色和浏览器顶栏的颜色。
 * 先看网址里的 ?sky=，再看这个标签页里记着的，都没有才按时间推算。
 * home：首页还要预取这种天色的大照片，并决定开场用不用长版式。
 * link 把登记的路径变成页面上实际用的网址（带内容指纹），预取的和显示的必须是同一个。
 */
export const skyBoot = (link = (src: string): string => src, home = true): string => {
  const each = <T>(value: (id: Sky) => T): string => JSON.stringify(Object.fromEntries(skyIds.map((id) => [id, value(id)]))), one = skyIds.join('|');
  const first = home ? `var p=${each((id) => [link(skyMedia[id].poster.wide.src), link(skyMedia[id].poster.narrow.src)])},l=d.createElement('link'),n=navigator.connection;l.rel='preload';l.as='image';l.href=p[r.dataset.sky][w.matchMedia('${narrowScreen}').matches?1:0];l.setAttribute('fetchpriority','high');d.head.appendChild(l);if(!w.matchMedia('(prefers-reduced-motion: reduce)').matches&&!(n&&n.saveData)&&w.WebGL2RenderingContext&&w.DecompressionStream&&w.innerHeight>=540)r.dataset.run=''`
    // 后退时浏览器会把旧页面原样端出来，天色可能已经变了：再对一次。提前在后台打开好的页面，换到前面来时也一样。首页有自己的一套（scripts/sky.ts）
    : `w.addEventListener('pageshow',function(e){if(e.persisted){t();d.dispatchEvent(new CustomEvent('sky:change'))}});if(d.prerendering)d.addEventListener('prerenderingchange',function(){t();d.dispatchEvent(new CustomEvent('sky:change',{detail:{now:true}}))})`;
  return `(function(d,w){var r=d.documentElement,b=${each((id) => skyTheme[id].colours.bar)},c=${clockSky.toString()};function t(){var q=(/[?&]sky=(${one})(?=&|$)/.exec(location.search)||[])[1],m=null,k;try{m=/^(${one}) (\\d+)( !)?$/.exec(sessionStorage.getItem('${SKY_KEY}'))}catch(e){}if(m&&!m[3]&&Math.abs(Date.now()-m[2])>${SKY_KEEPS})m=null;var s=q||(m?m[1]:c(Date.now())),f=q||(m&&m[3]);r.dataset.sky=s;if(f)r.dataset.skyFixed='';else delete r.dataset.skyFixed;if(q||!m)try{sessionStorage.setItem('${SKY_KEY}',s+' '+Date.now()+(f?' !':''))}catch(e){}k=d.querySelector('meta[name="theme-color"]');if(k)k.content=b[s]}t();${first}})(document,window)`;
};
