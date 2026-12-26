# Hyalite（vendored）

液体玻璃折射的实现来源。本项目**不通过包管理器安装**，而是按版本整体入库，便于离线构建与审计。

## 来源

- 项目：hyalite — Real refraction liquid glass for the web（SDF lens maps + SVG displacement + backdrop-filter，单文件、无 WebGL）
- 仓库：<https://github.com/VII-Cae/hyalite--liquid-glass>
- 作者：VII-Cae (VII)，Copyright (c) 2026
- 许可：MIT（完整文本见同目录 `LICENSE`）
- 版本：`0.5.0`（取自上游 `package.json`）
- 取用方式：从上游 `main` 分支原始文件直接下载，未修改内容

## 入库文件与校验和（sha256）

| 文件 | sha256 |
| --- | --- |
| `hyalite.js` | `5bd6e0a223438edba9fe6fd0ea58dca3bbac9a4f3fa6f29696474f3a050f29e` |
| `hyalite.d.ts` | `e30f345cf7bc95b2e5a5713aeb03f08d9b2e53955c168fe0ac7fa7486874f88` |
| `LICENSE` | `e1a1fd241d285c3105af800a9d463db8a87591375bf5294b387d578f032c39bf` |

## 为什么选它

- 纯 vanilla（无 React/Vue 运行时），符合 018 起“不引入框架”的约束；本项目只在 `src/scripts/glass.ts` 里调用。
- 真实边缘折射（按元素实际尺寸与四角半径生成透镜贴图），而不是只做模糊；这正是“苹果风液体玻璃”的关键观感。
- 通过 `backdrop-filter: url(#…)` 生效，仅 Chromium 完整支持；其余引擎自动保留普通毛玻璃回退。

## 使用与边界

- 原019曾挂载导航和功能卡；020以后导航已取消折射，当前仅桌面可见功能卡按需加载，手机/粗指针回退。实际调用以 `src/scripts/glass.ts` 为准。
- 仅在视口 ≥768px、且未启用 `prefers-reduced-transparency: reduce` 或 `prefers-contrast: more` 时启用；窄屏沿用原有毛玻璃，避免手机端滤镜开销。
- 元素由脚本加上 `data-liquid-glass`，CSS 侧再引用 Hyalite 写入的 `--hyalite` / `--hyalite-edge` 变量；无脚本或未启用时外观与之前一致。
- 滤镜贴图以 `data:` URL 提供，若将来加严格的 CSP，需要在 `img-src` 放行 `data:`。

## 升级方式

重新下载上游对应版本的 `hyalite.js`、`hyalite.d.ts`、`LICENSE`，更新本文件的版本号与校验和，并在 `docs/mcp-liquid-glass-019.md` 追加记录。
