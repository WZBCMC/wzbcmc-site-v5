/**
 * 走进校园页之前先彩排一遍。
 * 浏览器第一次遇到某种画法（带透明的渐变、柔和的影子、圆角照片、渐隐的遮罩），要让显卡现场编译，一种八十毫秒左右，这段时间整个画面停住；编译过一次就一直记着。
 * 校园页一露面就同时用到好几种，正好撞上换页的淡入。所以在首页空闲时，用几乎看不见的小块先各画一次，一次一种，画完就拿掉。
 * 小块的样式在 home.css 的 .rehearse，和校园页用同样的写法；那边添了新的画法，照样补一种就行，漏了也只是第一次进去慢一点。
 */
const KINDS = ['fade', 'rise', 'veil', 'card', 'sheet', 'glass', 'photo', 'print', 'tape'] as const;
const beat = (): Promise<void> => new Promise((done) => {
  const next = (): void => { requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 120))); };
  if ('requestIdleCallback' in window) requestIdleCallback(next, { timeout: 1500 }); else next();
});

const srcOf = (selector: string): string | null | undefined => document.querySelector(selector)?.getAttribute('src');
/** photo 是一张照片；mark 是徽标：没下载完、边到边画的照片走的是和徽标一样的画法，和完整的照片不同 */
export async function rehearse(photo = srcOf('[data-opening] .pins img'), mark = srcOf('.brand img')): Promise<void> {
  const box = document.createElement('div');
  box.className = 'rehearse'; box.setAttribute('aria-hidden', 'true');
  document.body.append(box);
  try {
    for (const kind of KINDS) {
      const one = document.createElement('i');
      one.dataset.kind = kind;
      if (kind === 'photo' || kind === 'print') {
        const src = kind === 'photo' ? photo : mark;
        if (!src) continue;
        const image = Object.assign(new Image(), { src, alt: '' });
        await image.decode().catch(() => undefined);
        one.append(image);
      }
      box.replaceChildren(one);
      await beat();
    }
  } finally { box.remove(); }
}
