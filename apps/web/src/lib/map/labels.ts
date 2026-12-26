/** 名称牌谁先露面：按重要程度排好，互相压住的后来者收起来，画面上永远读得清 */
export interface Tag { readonly id: string; readonly x: number; readonly y: number; readonly w: number; readonly h: number; /** 越小越要紧 */ readonly order: number }
export interface Room { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }
/**
 * held 是上一帧写着的：它们先挑位置，而且挨得近一点也不收；新来的要空得更宽才写上去。
 * 镜头转动时两块牌子远近一直在换，没有这条就会你一下我一下地闪。
 */
export function pickTags(tags: readonly Tag[], space: Room, taken: readonly Room[] = [], margin = 6, held: ReadonlySet<string> = new Set()): ReadonlySet<string> {
  const boxes: Room[] = [...taken], shown = new Set<string>();
  const rank = ({ id, order }: Tag): number => (order >= 100 && held.has(id) ? 100 + order / 1e4 : order); // 100 以内的（选中的、路线上的）永远在前
  for (const { id, x, y, w, h } of [...tags].sort((a, b) => rank(a) - rank(b))) {
    const own = held.has(id) ? margin / 3 : held.size ? margin * 2 : margin, box = { left: x - w / 2 - own, right: x + w / 2 + own, top: y - h - own, bottom: y + own };
    if (x < space.left || x > space.right || y < space.top || y - h > space.bottom) continue;
    if (boxes.some((other) => box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top)) continue;
    boxes.push(box); shown.add(id);
  }
  return shown;
}
