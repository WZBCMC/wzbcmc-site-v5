/** 地图页换天色：和首页的天色按钮同一套规矩（网址里的 ?sky=、这个标签页里记着的），换完全站都是这一种 */
import { clockSky, isSky, SKY_KEY, skyTheme, type Sky } from '../../lib/sky';
export const skyNow = (): Sky => { const id = document.documentElement.dataset.sky; return isSky(id) ? id : 'day'; };
export const skyPicked = (): Sky | '' => ('skyFixed' in document.documentElement.dataset ? skyNow() : '');
export function pickSky(want: Sky | '', now = Date.now()): Sky {
  const root = document.documentElement, sky = want || clockSky(now), url = new URL(location.href);
  root.dataset.sky = sky; root.toggleAttribute('data-sky-fixed', !!want);
  if (want) url.searchParams.set('sky', want); else url.searchParams.delete('sky');
  history.replaceState(history.state, '', url);
  try { sessionStorage.setItem(SKY_KEY, `${sky} ${now}${want ? ' !' : ''}`); } catch { /* 记不住就只管这一页 */ }
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', skyTheme[sky].colours.bar ?? '');
  document.dispatchEvent(new CustomEvent('sky:change'));
  return sky;
}
