/**
 * 模型右下角的地标开关（components/MarkTools.astro）：照片标记显示还是收起。首页开场和校园沙盘用同一份选择，记在这台设备上。
 * 显示和收起写在 pins.css：外面那层有 data-no-pins 就收起照片。
 * 以前旁边还有一个「楼名」开关，和它记在同一处（+names）；现在楼名由沙盘在指着、选中时写出来，旧的记录读到就顺手清掉。
 */
const KEY = 'wzbc-marks';
const keepMarks = (on: boolean): void => { try { localStorage.setItem(KEY, on ? '+pins' : '-pins'); } catch { /* 不让存就只管这一页 */ } };
export const readMarks = (): boolean => {
  try {
    const kept = localStorage.getItem(KEY) ?? '', on = !kept.includes('-pins');
    if (kept.includes('names')) keepMarks(on);
    return on;
  } catch { return true; }
};

export function initMarks(): void {
  document.querySelectorAll<HTMLElement>('[data-mark-tools]').forEach((tools) => {
    const host = tools.closest<HTMLElement>('[data-marks-host]'), toggle = tools.querySelector<HTMLButtonElement>('[role="switch"]');
    if (!host || !toggle) return;
    let on = readMarks();
    const show = (): void => {
      toggle.setAttribute('aria-checked', String(on));
      host.toggleAttribute('data-no-pins', !on);
      host.dispatchEvent(new CustomEvent('marks:change'));
    };
    toggle.addEventListener('click', () => { on = !on; keepMarks(on); show(); });
    addEventListener('pageshow', (event) => { if (event.persisted) { on = readMarks(); show(); } });
    // 首页开场那一处，外面一层跟着滚动显隐（opening.ts），沙盘的等模型显出来才放行（sandbox.ts）；其余的一开始就能用
    if (!('sandbox' in host.dataset)) tools.inert = false;
    show();
  });
}
initMarks();
