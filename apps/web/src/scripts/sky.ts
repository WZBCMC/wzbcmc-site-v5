/**
 * 首页天色：白天 / 傍晚 / 晴夜 / 雨天，由北京时间和瓯海的天气决定；首屏另有一排手动按钮（components/SkyDemo.astro）。
 * 颜色、照片、灯光都由 CSS 根据 <html data-sky> 决定，第一帧的天色在 <head> 里已经定好（lib/sky.ts）。这里只负责：
 * 问一次天气、到点自动换、先把照片取好再换，在可以播放时把封面换成循环视频，以及按素材登记表决定要不要在网页上下雨。
 * 每次换了天色都记在这个标签页里，点到别的页面时接着用同一种，不会一页白天、一页晚上。
 */
import { weatherApiEnabled } from '../lib/demo';
import { clockSky, isSky, narrowScreen, readSky, skyMedia, SKY_KEEPS, SKY_KEY, weatherSky, type Clip, type Sky } from '../lib/sky';
import { initNight } from './night';
import type { Rain } from './rain';

/** 天气接口最多等这么久；等不到就继续用时间推算的结果，不提示 */
export const WEATHER_PATIENCE = 1500;
const WEATHER_EVERY = 15 * 60_000, CLOCK_EVERY = 60_000;

/** 取回一次天气；任何问题都返回 null */
export async function askWeather(patience = WEATHER_PATIENCE): Promise<Sky | null> {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), patience);
  try {
    const response = await fetch('/api/v1/weather', { signal: stop.signal, credentials: 'omit' });
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return null;
    const text = await response.text();
    return text.length > 8192 ? null : weatherSky(JSON.parse(text));
  } catch { return null; } finally { clearTimeout(timer); }
}

/** 图片取回并解码后才算准备好；失败或太慢也放行，天色不能因为网络卡住。中途改选了别的（signal），就不再等、也不再解码 */
const pictureReady = (img: HTMLImageElement, signal: AbortSignal): Promise<void> => new Promise((resolve) => {
  const finish = (): void => { clearTimeout(deadline); resolve(); }, deadline = setTimeout(finish, 8000), once = { once: true, signal };
  const decode = (): void => { if (img.naturalWidth && typeof img.decode === 'function') img.decode().then(finish, finish); else finish(); };
  signal.addEventListener('abort', finish, { once: true });
  img.loading = 'eager';
  if (img.complete && img.naturalWidth) { decode(); return; }
  img.addEventListener('load', decode, once);
  img.addEventListener('error', finish, once);
});
/** 等浏览器自己排完一次版。不去读 offsetWidth 催它：那会把整页当场重排一遍 */
const nextPaint = (): Promise<void> => new Promise((resolve) => { if (document.hidden) resolve(); else requestAnimationFrame(() => { setTimeout(resolve, 0); }); });

export interface SkyController { current(): Sky; show(sky: Sky): Promise<void>; stop(): void }

export function initSky(): SkyController | null {
  const root = document.documentElement, stage = document.querySelector<HTMLElement>('[data-sky-stage]');
  if (!stage) return null;
  const layers = [...stage.querySelectorAll<HTMLElement>('[data-sky-layer]')];
  const layerOf = (sky: Sky): HTMLElement | undefined => layers.find((layer) => layer.dataset.skyLayer === sky);
  const theme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let current: Sky = isSky(root.dataset.sky) ? root.dataset.sky : clockSky(Date.now());
  let waiting: { readonly stop: AbortController; readonly layer: HTMLElement | undefined } | undefined, onScreen = true;
  /** 首屏在屏幕上，照片也没有整张化开。看不见的画布还接着画，攒下的活会在它露面时一次补上，画面就停住 */
  const seen = (): boolean => onScreen && stage.style.visibility !== 'hidden';

  // —— 循环视频 ——
  const saver = (): boolean => { const net = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection; return net?.saveData === true || /2g/.test(net?.effectiveType ?? ''); };
  const calm = (video: HTMLVideoElement): void => { video.pause(); delete video.dataset.playing; };
  const roll = (): void => {
    for (const layer of layers) {
      const video = layer.querySelector<HTMLVideoElement>('video');
      if (!video) continue;
      if (layer.dataset.skyLayer !== current || !seen() || document.hidden || reduced.matches || saver() || 'failed' in video.dataset) { calm(video); continue; }
      if (!video.childElementCount) {
        const clips = JSON.parse(video.dataset.clips ?? '{}') as { wide?: Clip[]; narrow?: Clip[] };
        const list = (matchMedia(narrowScreen).matches && clips.narrow?.length ? clips.narrow : clips.wide) ?? [];
        const fail = (): void => { video.dataset.failed = ''; calm(video); };
        if (!list.length) { fail(); continue; }
        list.forEach(({ src, type }, index) => {
          const source = Object.assign(document.createElement('source'), { src, type });
          if (index === list.length - 1) source.addEventListener('error', fail); // 最后一个也播不了，就停在封面
          video.append(source);
        });
        video.muted = true; // 写在标签上的 muted 对脚本启动的播放不一定算数
        video.addEventListener('playing', () => { video.dataset.playing = ''; });
        video.addEventListener('error', fail);
        video.load();
      }
      // 被浏览器拒绝自动播放时也只是停在封面
      video.play()?.catch(() => { if (video.paused) delete video.dataset.playing; });
    }
  };

  // —— 网页端的雨：素材本身没有雨滴时才画 ——
  const falls = new Map<Sky, Promise<Rain | null>>();
  const pour = (): void => {
    const wants = skyMedia[current].weatherOverlay === 'rain', sky = current, layer = layerOf(sky);
    if (wants && layer && !falls.has(sky)) falls.set(sky, import('./rain').then(({ canRain, createRain }) => (canRain() ? createRain(layer, skyMedia[sky].ground) : null)).catch(() => null));
    falls.forEach((fall, id) => void fall.then((rain) => rain?.run(id === current && seen() && !document.hidden && !reduced.matches)));
  };
  const live = (): void => { roll(); pour(); };

  // 网址里写了 ?sky=…，就固定住，不再自己变，方便验收
  const fixed = (): boolean => 'skyFixed' in root.dataset;
  /** 记下来给别的页面用。时刻用定下天色的那一刻，过了 40 分钟就重新按时间推算 */
  const keep = (at = Date.now()): void => { try { sessionStorage.setItem(SKY_KEY, `${current} ${at}${fixed() ? ' !' : ''}`); } catch { /* 不让存就算了，下一页按时间推算 */ } };
  const apply = (sky: Sky): void => {
    current = sky;
    root.dataset.sky = sky;
    if (theme) requestAnimationFrame(() => { theme.content = getComputedStyle(root).getPropertyValue('--bar').trim() || theme.content; }); // 放到下一帧，跟着那一帧的样式一起算
    document.dispatchEvent(new CustomEvent('sky:change', { detail: { sky } }));
    live();
  };
  const show = async (sky: Sky): Promise<void> => {
    // 前一次还没换成就又挑了别的：不再等它的照片，那一层也收起来，不占排版和显存
    waiting?.stop.abort(); delete waiting?.layer?.dataset.ready; waiting = undefined;
    if (sky === current) return;
    const layer = layerOf(sky);
    if (layer) {
      const stop = new AbortController(), fresh = !('ready' in layer.dataset), mine = waiting = { stop, layer: fresh ? layer : undefined };
      layer.dataset.ready = ''; // 先以透明状态排好版，接下来的淡入才有起点
      await Promise.all([fresh ? nextPaint() : undefined, ...[...layer.querySelectorAll('img')].map((img) => pictureReady(img, stop.signal))]);
      if (waiting !== mine) return; // 等照片的时候又变了，只认最后一次
      waiting = undefined;
    }
    const leaving = layerOf(current);
    if (leaving) leaving.dataset.ready = ''; // 换下来的那张留着淡出，中间不露底色
    apply(sky);
  };

  apply(current);
  initNight(stage);
  if ('IntersectionObserver' in window) new IntersectionObserver((entries) => { onScreen = entries.some((entry) => entry.isIntersecting); live(); }).observe(stage);
  stage.addEventListener('photo:seen', live);
  document.addEventListener('visibilitychange', live);
  reduced.addEventListener?.('change', live);

  // —— 时间与天气 ——
  // 从别的页面回来时，上次问到的天气还没过期就接着用
  const last = readSky();
  let heard: { sky: Sky; at: number } | null = last && !last.fixed && last.sky !== clockSky(last.at) ? last : null, asked = -Infinity;
  const settle = async (): Promise<void> => {
    if (fixed()) return;
    const fresh = heard && Date.now() - heard.at < SKY_KEEPS ? heard : null;
    await show(fresh ? fresh.sky : clockSky(Date.now()));
    if (!fixed()) keep(fresh?.at);
  };
  const ask = async (): Promise<void> => {
    if (fixed() || !weatherApiEnabled || document.hidden || Date.now() - asked < WEATHER_EVERY) return;
    asked = Date.now();
    const sky = await askWeather();
    heard = sky ? { sky, at: Date.now() } : heard;
    if (sky) void settle();
  };
  const follow = (): void => { void settle(); void ask(); };
  // 首屏的天色按钮：先改好 data-sky-fixed，再发 sky:pick；sky 为空是恢复自动。点的那一种已经在屏幕上时也要记下来，别的页面才跟得上
  const pick = (event: Event): void => { const { sky } = (event as CustomEvent<{ sky: Sky | null }>).detail; if (sky) void show(sky).then(() => { if (fixed()) keep(); }); else follow(); };
  // 后退回来的是旧页面原样：这段时间里天色可能在别的页面换过，先认最新的那份
  const back = (): void => { const kept = readSky(); if (kept) { root.toggleAttribute('data-sky-fixed', kept.fixed); heard = !kept.fixed && kept.sky !== clockSky(kept.at) ? kept : null; if (kept.fixed) void show(kept.sky); } follow(); };
  void ask();
  const timer = setInterval(follow, CLOCK_EVERY);
  addEventListener('pageshow', (event) => { if (event.persisted) back(); });
  document.addEventListener('sky:pick', pick);
  return { current: () => current, show, stop: () => { clearInterval(timer); document.removeEventListener('sky:pick', pick); } };
}

if (typeof document !== 'undefined' && document.querySelector('[data-sky-stage]')) initSky();
