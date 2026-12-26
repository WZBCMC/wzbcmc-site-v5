/**
 * 网页端的雨：一层细雨，加上落在湿地面上的淡淡水圈。
 * 只在素材登记表里写了 weatherOverlay: 'rain' 时才下载这段代码（见 lib/sky.ts），给「雨天光影、湿地反光、但游戏里关掉了雨滴」的底图用。
 * 画布夹在照片和首屏文字之间，不会盖住标题、玻璃和按钮；雨丝很淡，大楼看得清。
 * 减少动态效果、省流量、配置低的设备上不下雨；画着画着掉帧，先减半，再不行就停，只留清晰的照片。
 */
interface Drop { x: number; y: number; near: number; speed: number; length: number; width: number; alpha: number }
interface Ring { x: number; y: number; size: number; age: number; life: number }
export interface Rain { run(on: boolean): void; dispose(): void }

const SLANT = -.13;
/** 两次画之间至少隔这么久（毫秒）：每秒 60 次足够，高刷新率的屏幕不必跟着多画几倍 */
const EVERY = 14;
/** 每次开始下雨的头两秒不算快慢：那时候页面自己还在忙，不能当成这台机器画不动 */
const WARMING = 2000;

/** 这台设备适不适合一直画 */
export const canRain = (): boolean => {
  const device = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  return !matchMedia('(prefers-reduced-motion: reduce)').matches && device.connection?.saveData !== true
    && (device.hardwareConcurrency ?? 8) > 2 && (device.deviceMemory ?? 8) > 2;
};

/** ground：湿地面在画面里从多高到多高（0 是顶边，1 是底边） */
export function createRain(host: HTMLElement, ground: readonly [number, number] = [.76, 1]): Rain | null {
  const canvas = document.createElement('canvas'), context = canvas.getContext?.('2d');
  if (!context) return null;
  canvas.className = 'sky-rainfall';
  canvas.setAttribute('aria-hidden', 'true');
  host.append(canvas);
  // 一条两头虚、中间实的雨丝，画一次反复用
  const streak = document.createElement('canvas');
  streak.width = 3; streak.height = 64;
  const ink = streak.getContext('2d')!, fade = ink.createLinearGradient(0, 0, 0, 64);
  fade.addColorStop(0, '#e8eefa00'); fade.addColorStop(.75, '#e8eefac0'); fade.addColorStop(1, '#ffffff');
  ink.fillStyle = fade; ink.fillRect(1, 0, 1, 64); ink.globalAlpha = .35; ink.fillRect(0, 0, 3, 64);

  let width = 0, height = 0, wetTop = 0, wetEnd = 0, ratio = 1, drops: Drop[] = [], rings: Ring[] = [], frame = 0, last = 0, pace = 16, share = 1, ran = 0, stopped = false;
  const fresh = (anywhere: boolean): Drop => {
    const near = Math.random() ** 2.6; // 远处的多，近处的少
    return { near, x: Math.random() * (width + height * .2), y: anywhere ? Math.random() * height : -80 - Math.random() * height * .2, speed: 760 + near * 1250, length: 14 + near * 82, width: .9 + near * 1.6, alpha: .46 - near * .2 };
  };
  // 照片可能比屏幕大得多（手机上裁掉了两边），雨只画看得见的那一块
  const resize = (): void => {
    const view = host.parentElement ?? host, tall = host.clientHeight, left = host.offsetLeft, top = host.offsetTop;
    if (!tall && width) return; // 这一层收起来了，尺寸等它再出现时算
    ratio = Math.min(devicePixelRatio || 1, 1.5); width = view.clientWidth; height = view.clientHeight;
    wetTop = top + ground[0] * tall; wetEnd = Math.min(height, top + ground[1] * tall);
    Object.assign(canvas.style, { left: `${-left}px`, top: `${-top}px`, width: `${width}px`, height: `${height}px` });
    canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
    drops = Array.from({ length: Math.round(Math.min(320, width * height / 4300) * share) }, () => fresh(true));
    rings = [];
  };
  const draw = (now: number): void => {
    frame = requestAnimationFrame(draw);
    if (last && now - last < EVERY) return;
    const gap = Math.min(now - (last || now - 16), 60), step = gap / 1000;
    last = now; ran += gap;
    if (ran > WARMING) pace += (gap - pace) * .04;
    if (pace > 27) { share *= .5; pace = 16; if (share < .3) { api.dispose(); return; } resize(); }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    // 水圈：越靠近画面底边离得越近，画得越大
    while (rings.length < width / 46 * share) { const depth = Math.random() ** .7; rings.push({ x: Math.random() * width, y: wetTop + (wetEnd - wetTop) * depth, size: 3 + depth * 17, age: -Math.random() * .5, life: .42 + depth * .34 }); }
    context.strokeStyle = '#e6edf8'; context.lineWidth = .9;
    rings = rings.filter((ring) => {
      ring.age += step;
      const t = ring.age / ring.life;
      if (t >= 1) return false;
      if (t > 0) { context.globalAlpha = .44 * (1 - t) ** 1.5; context.beginPath(); context.ellipse(ring.x, ring.y, ring.size * (.25 + t * .75), ring.size * (.25 + t * .75) * .26, 0, 0, Math.PI * 2); context.stroke(); }
      return true;
    });
    context.setTransform(ratio, 0, SLANT * ratio, ratio, 0, 0);
    drops.forEach((drop, i) => {
      drop.y += drop.speed * step;
      if (drop.y > height + 20) drops[i] = fresh(false);
      context.globalAlpha = drop.alpha;
      context.drawImage(streak, drop.x, drop.y - drop.length, drop.width, drop.length);
    });
    context.globalAlpha = 1;
  };
  const halt = (): void => { cancelAnimationFrame(frame); frame = 0; last = 0; ran = 0; };
  const api: Rain = {
    run(on) {
      if (stopped || on === !!frame) return;
      halt();
      if (on) { if (!width) resize(); frame = requestAnimationFrame(draw); return; }
      // 换天色、滑出首屏时停在原样，随照片一起淡出；中途开了「减少动态效果」就把停在半空的雨丝擦掉
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) { context.setTransform(1, 0, 0, 1, 0, 0); context.clearRect(0, 0, canvas.width, canvas.height); }
    },
    dispose() { halt(); stopped = true; observer?.disconnect(); canvas.remove(); }
  };
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { if (width) resize(); }) : undefined;
  observer?.observe(host);
  return api;
}
