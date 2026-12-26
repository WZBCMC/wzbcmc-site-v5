# 文档索引

本目录是**维护者手册**。如果你是接手这个项目的人，从这里开始读。

> 本项目的文档分三层：
> 1. **本手册**（`docs/` 下 8 份）—— 讲"整体怎么跑、我们改过什么、出事怎么办"
> 2. **组件文档**（`infra/*/README.md`）—— 讲单个组件的细节，本手册只做索引不重复
> 3. **上游设计文档**（`docs/` 下 5 份 + `apps/web/README.md`）—— 上游作者写的原始文档
>
> ### 统一规范：每份文档顶部的「文档状态」块
>
> 本仓库的每份文档**第一屏都能看到状态块**，格式统一为：
>
> ```
> > ## 文档状态：当前有效 / 部分过时 / 已过时 / 历史记录
> > （若已过时）写清：哪些内容被现状取代、当前事实以哪一篇为准
> ```
>
> 上游文档的**正文一律保留原文** —— 因为它们记录了**设计意图与当时的取舍**
> （例如"地图原本为什么打算走独立子域"），删掉就再也说不清了。
> 所以读上游文档时：**先看状态块，再看正文；正文里被状态块点名的句子不要采信。**


---

## 五分钟上手

```
项目是什么     温州商学院 Minecraft 社团官网（wzbcmc.cn / www.wzbcmc.cn）
技术形态       Astro 静态多页站  +  同站 PHP API（3 个端点）
线上在哪       150.158.12.29（腾讯云上海，宝塔面板）
代码在哪       GitHub 私有仓库 YimingZhanshen/wzbcmc-site-v2
从哪条分支      demo-01（上游作者分支）→ content-01 等我们的分支

最短路径：
  docs/ARCHITECTURE.md     先搞清目录与数据流
  docs/OUR-CHANGES.md      再搞清"哪些是我们加的、哪些是上游的"   ← 最关键
  docs/OPERATIONS.md       然后学怎么构建 / 部署 / 回滚
```

---

## 本手册

| 文档 | 讲什么 | 什么时候看 |
| --- | --- | --- |
| [ARCHITECTURE.md](ARCHITECTURE.md) | 项目定位、目录导览、构建产物、数据流、三个页面层 | 第一次接触项目 |
| [OUR-CHANGES.md](OUR-CHANGES.md) | **我们相对上游的全部改动清单**，以及上游更新时怎么合 | 上游推了新代码 / 想知道某个文件是谁改的 |
| [FRONTEND-V3.md](FRONTEND-V3.md) | 前端第三版（含第四轮和 v4.1）：自动天色与全站配色、首页开场、校园沙盘、楼名登记、照片编号对照、社员截图、**滚动性能的规矩**、临时演示开关 | 改页面 / 换照片 / 改楼名 / 改标题文案 / 加动画之前 |
| [HERO-MEDIA.md](HERO-MEDIA.md) | 首屏四种天色的素材怎么拍、循环视频和网页雨点怎么接 | 要拍新素材 / 换首屏图片或视频 |
| [OPERATIONS.md](OPERATIONS.md) | 构建链、打包、部署、回滚、日常检查、**故障排查手册** | 要发布 / 出故障 |
| [INFRASTRUCTURE.md](INFRASTRUCTURE.md) | 服务器、域名与 DNS、证书、nginx 布局、宝塔注意、数据库与凭据策略 | 要改配置 / 加子域 / 排查环境问题 |
| [ROADMAP.md](ROADMAP.md) | 已知未做、已知未修、未来规划 | 想接着往下做 |

---

## 全部文档清单（含状态）

| 文档 | 状态 | 讲什么 |
| --- | --- | --- |
| `README.md`（仓库根） | 当前有效 | 项目门面：常用命令、目录、文档地图 |
| `docs/README.md` | 当前有效 | 本索引 |
| `docs/ARCHITECTURE.md` | 当前有效 | 项目定位、三代历史、目录导览、三个页面层、数据流 |
| `docs/OUR-CHANGES.md` | 当前有效 | **我们相对上游的全部改动 + 上游更新怎么合** |
| `docs/FRONTEND-V3.md` | 当前有效 | 前端第三版的结构、素材与维护方法（分支 `feat/frontend-v2`，写作时未部署） |
| `docs/HERO-MEDIA.md` | 当前有效 | 首屏素材的拍摄与投放说明 |
| `docs/FRONTEND-V2.md` | **已过时** | 前端第二版的说明，已由 V3 取代 |
| `docs/OPERATIONS.md` | 当前有效 | 构建链、部署、回滚、日常检查、**故障排查手册** |
| `docs/INFRASTRUCTURE.md` | 当前有效 | 服务器、域名/DNS、证书、nginx 布局、宝塔注意、数据库、凭据 |
| `docs/ROADMAP.md` | 当前有效 | 未来规划、已决定暂不修的缺陷、运维缺口 |
| `infra/api/README.md` | 当前有效 | 三个 API 端点的契约与加固 |
| `infra/nginx/README.md` | 当前有效 | nginx 片段分工、include 关系、宝塔行为边界 |
| `infra/seo/README.md` | 当前有效 | SEO 后处理与 IndexNow |
| `ASSET_RIGHTS.md` | 当前有效 | 素材授权清单 + 2026-09-20 决策记录 |
| `docs/DEPLOY_DEMO.md` | **已过时** | Demo 阶段的独立内测站部署方案 |
| `docs/GITHUB_DEMO.md` | **已过时** | 上游的"干净导出"流程（本项目未采用） |
| `apps/web/README.md` | **已过时** | Demo 阶段的开发日志式说明 |
| `docs/MAP_ARTIFACTS.md` | **部分过时** | 047 制品入库与替换（部署部分已执行） |
| `docs/BLUEMAP_046.md` | **历史记录** | 046 的地图裁剪说明 |
| `infra/maps/README.md` | 组件文档（上游） | 地图准备与校验工具 |
| `apps/web/src/vendor/hyalite/PROVENANCE.md`<br>`apps/web/public/assets/fonts/pixelify/README.md` | 第三方 | 随依赖/字体附带，不要改 |

---

## 组件文档（在各自目录里）


| 位置 | 覆盖内容 |
| --- | --- |
| [`infra/api/README.md`](../infra/api/README.md) | 三个 API 端点的契约、加固策略（限流/防枚举/审计日志）、只读兜底 |
| [`infra/nginx/README.md`](../infra/nginx/README.md) | nginx 片段的分工、线上 include 关系、宝塔面板的行为边界 |
| [`infra/seo/README.md`](../infra/seo/README.md) | SEO 后处理做了什么、为什么这么做、怎么复现 |
| [`infra/maps/README.md`](../infra/maps/README.md) | 地图制品的准备与校验（上游） |
| [`apps/web/README.md`](../apps/web/README.md) | Astro 应用本身（上游） |
| [`ASSET_RIGHTS.md`](../ASSET_RIGHTS.md) | 素材授权清单 + 我们追加的决策记录 |

---

## 假如你只想知道三件事

1. **改页面** → 改 `apps/web/src/`，然后走 `docs/OPERATIONS.md` 的构建链；**不要忘记 SEO 后处理那一步**，否则 title/canonical/sitemap 都不会更新。
2. **改服务器配置** → 改 `infra/nginx/`，但**线上用的是 `/www/deploy/wzbcmc-seo/` 下的派生副本，不是仓库原件**，必须手动同步（见 `OPERATIONS.md`）。
3. **上游推了新代码** → 先读 `docs/OUR-CHANGES.md` 的"上游更新怎么合"，里面有逐文件的冲突风险清单。
