/**
 * 社员截图。画面里只要出现其他人的角色或名字，就必须先拿到每个人的同意。
 * consentConfirmed 是唯一的发布开关：为 false 时页面不引用图片，也不留空位；图片文件同样不进仓库。
 *
 * 增加一张作品：把图片放进 public/assets/members/，在下面登记，确认授权后把开关写成 true。
 * tests/members.test.ts 会检查「开关」与「文件是否存在」一致。
 */
export interface MemberShot {
  readonly id: string;
  readonly src: string;
  readonly small: string;
  readonly width: number;
  readonly height: number;
  readonly title: string;
  readonly alt: string;
  /** 署名按作者本人希望的写法填写；未确认就留空，页面不显示 */
  readonly author: string;
  /** 照片下面的一句话 */
  readonly note: string;
  /** 人物太小时，从原图裁一块近景 */
  readonly close?: { readonly src: string; readonly width: number; readonly height: number; readonly alt: string };
  readonly consentConfirmed: boolean;
}

export const memberShots: readonly MemberShot[] = [
  {
    // 18 号：photo/2025-05-19_22.19.40.png，红砖楼前台阶上的 8 人合影。
    // 项目负责人 2026-12-24 确认：「18 号 8 人合影已有授权」。
    id: 'group-2025-05-19',
    src: '/assets/members/group-2025-05-19.webp',
    small: '/assets/members/group-2025-05-19-960.webp',
    width: 1920,
    height: 1027,
    title: '台阶上的合影',
    alt: '八位社员的游戏角色并排坐在红砖楼前的台阶上，头顶是大片云和蓝天',
    author: '',
    note: '八位社员，坐在红砖楼前的台阶上。',
    close: { src: '/assets/members/group-2025-05-19-close.webp', width: 1000, height: 280, alt: '合影近景：八个角色并排坐着，皮肤各不相同' },
    consentConfirmed: true
  }
];

export const publishedShots = memberShots.filter((shot) => shot.consentConfirmed);
