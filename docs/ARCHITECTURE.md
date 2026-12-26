# 架构与目录

## 一、这是什么

**温州商学院 Minecraft 社团官网**。

- 对外域名：`wzbcmc.cn` / `www.wzbcmc.cn`（canonical 统一为 `https://www.wzbcmc.cn`）
- 站点定位：社团官网 + 校园复建地图入口 + 服务器状态 + 皮肤站/邀请码入口 + 校内常用入口
- 形态：**纯静态多页站**（Astro 预渲染）+ **同站 PHP API**（6 个端点：服务器状态、天气、皮肤站统计、校内领码、校外申请与回执）

### 三代历史（读代码时会遇到的历史包袱）

| 代次 | 时间 | 内容 | 残留 |
| --- | --- | --- | --- |
| 第一代 | 至 2026-09-04 | PHP 旧站（`index.php` + `music.php` 等） | 旧路径已 301/410；内容留档 `/www/wwwroot/wzbcmc.cn.__old_20260920/` |
| 第二代 | 2026-09-04 ~ 09-20 | Vue 3 SPA（`app.c3154996.js`） | 已全部下架；`main` 分支上仍有 `wzbcmc-vue/` |
| **第三代** | **2026-09-20 起** | **Astro 静态站（当前线上）** | 本次交付 |

> 换到第三代时**接受了功能倒退**（旧站有登录、音乐播放器等），然后把老项目里三个有价值的功能按新架构补了回来（见 `OUR-CHANGES.md`）。

## 二、技术栈

| 层 | 技术 | 备注 |
| --- | --- | --- |
| 页面 | **Astro 7.3.3**，`output: 'static'`，`build.format: 'file'` | 出 12 个官网页面和 2 个地图页，零 UI 框架 |
| 样式 | 9 个 CSS（`apps/web/src/styles/`），其中 `fonts.css` 由字体脚本生成 | 无 Tailwind 等；结构见 [FRONTEND-V3.md](FRONTEND-V3.md) |
| 交互 | 自写 TS 脚本（`apps/web/src/scripts/`） | `server-status` / `invite` 负责调 API，`apply` / `receipt` / `copy` 管校外申请和结果页；`sky` / `night` / `rain` 管首页天色、天气和雨点，`opening` 管首页照片化成白膜；`model` / `stage` / `tint` 是白膜引擎和染色，`sandbox` / `album` / `plan` 管方块温商的沙盘、画册和总平面；`scroll` 是全站唯一的滚动进度，`ruler`（以方块为尺）跟着它走，`ahead` 提前解码下面的大图；其余（`app` / `carousel` / `dialogs` / `glass` / `motion` / `scroll-reveal`）负责菜单、动效与弹窗 |
| 地图 | 自写的 2D（正北朝上的分块图）和 3D（three.js）两个页面，数据包由 `infra/maps/` 生成 | 纯静态托管，**不连 MC 服务器** |
| 后端 | **PHP 8.1**（宝塔自带），无框架 | `infra/api/`，只对 `/api/` 开 PHP |
| 数据库 | MySQL（**与皮肤站共用 `wzbcmc` 库**） | 只读用途，运行时 SET TRANSACTION READ ONLY |
| 构建工具 | Node 24 + 作者自写的 `infra/demo/*.cjs` | 不用 Astro 官方 CLI 打包 |

## 三、目录导览

```
wzbcmc-site-v5/
├── apps/web/                    Astro 应用（页面源码在这里）
│   ├── src/pages/               12 个官网页面 .astro，另有 2 个地图页
│   ├── src/components/          30 个页面区块（含我们新增的 SkinStats.astro）
│   ├── src/scripts/             前端 TS（含我们新增的 invite.ts）
│   ├── src/lib/                 demo.ts（功能开关）/ services.ts（站点数据）/ launcher.ts（启动器两端的版本与下载链接）/ faq.ts（常见问题）/ buildings.ts（楼名）/ campus.ts camera.ts looks.ts（沙盘）/ photos.ts members.ts sky.ts（照片、社员截图、天色）/ stamp.ts（素材网址的内容指纹）
│   ├── scripts/                 生成素材：字体裁切、首屏照片、校园白膜；构建收尾 keep-scripts.mjs
│   ├── public/                  原样拷到站点根：图标、robots.txt、IndexNow key
│   └── dist/                    构建产物（不入 Git）
│
├── infra/
│   ├── demo/                    上游：构建 / 打包 / 导出 / 预览脚本
│   ├── seo/                     我们：SEO 后处理 optimize.cjs + IndexNow + nginx 变体
│   ├── api/                     我们：同站 API（PHP）
│   ├── nginx/                   我们：nginx 配置片段（含 legacy-redirects.conf）
│   └── maps/                    上游：地图准备与校验器
│
├── map-artifacts/               地图制品（**进 Git**，约 249MB / 7777 文件）
├── docs/                        本手册 + 上游 4 份文档
├── ASSET_RIGHTS.md              素材授权清单（含我们追加的决策记录）
└── README.md / EXPORT_MANIFEST.json      上游
```

## 四、构建产物长什么样

一次完整构建 + SEO 后处理产出：

```
dist/
├── index.html campus.html servers.html launcher.html join.html skin.html
├── maps.html invite.html invite-result.html
├── school.html 404.html                             ← 11 个官网页面
├── _astro/                                           ← 带 hash 的 CSS/JS
├── assets/                                           ← 图片、图标、og-cover.jpg
├── robots.txt / sitemap.xml                          ← 由 optimize.cjs 生成
└── <IndexNow key>.txt                                ← 来自 public/
```

**注意**：`campus-maps/`（255MB 地图）**不在 `dist/` 里**，由 `infra/demo/package.cjs --maps` 单独合并进 release。日常改页面不需要重新打包地图。

## 五、三个"页面层"（改东西前先分清你在哪一层）

| 层 | 路径 | 谁维护 | 改完怎么生效 |
| --- | --- | --- | --- |
| **静态页面** | `apps/web/src/` → 构建 → 站点根 | 我们 | 重新构建 + 部署 HTML（约 160KB，不动地图） |
| **地图** | `map-artifacts/` → package → 站点 `campus-maps/` | 上游出品 | 整目录替换（255MB，只在地图更新时做） |
| **API** | `infra/api/` → 站点根 `api/` + 站点根外 `APP_ROOT` | 我们 | 只传 PHP 文件（约 64KB） |
| **服务器配置** | `infra/nginx/` → `/www/deploy/wzbcmc-seo/` | 我们 | 手动同步 + `nginx -t` + reload |

## 六、数据流

```
访客浏览器
  │
  ├─ 静态页面 ────────────────► nginx（纯静态，gzip_static）
  │
  ├─ 地图瓦片 ────────────────► nginx（.prbm.gz 直出 + 稀疏瓦片 204）
  │
  └─ /api/v1/* ───────────────► nginx（只这一处开 PHP）
                                   │
                                   └─ PHP（infra/api）
                                        ├─ 优先读 WZBC_DB_ENV，未设置才兼容旧 Skin 路径
                                        ├─ MySQL（wzbcmc 库，只读）
                                        ├─ 读取天气快照或上海时区时钟，Web 不出网
                                        └─ 读取 CLI 每 30 秒异步采集的 MC 快照

校外申请
  填表 → POST /api/v1/invite-applications → PHP 签名后转给 Skin → 返回申请编号
  私密链接 /invite-result#凭证 → 浏览器取出凭证 → POST …/receipt → 审核进度或邀请码
  凭证由浏览器生成，提交时只发摘要；官网不落库

皮肤站（skin.wzbcmc.cn，Blessing Skin）
  └─ 独立的第三方应用；官网通过 /api/v1/skin-stats 只读它的数据
     官网的 servers 页会直接 <img> 引用它的 /avatar/player/* 头像
```

**关键**：官网与皮肤站是**两个独立的站**，共用一个 MySQL 库。官网对库永远只读。

## 七、几条硬约束（别踩）

1. **站点根目录与 release 是副本关系，不是软链**：更新静态文件后，`/www/wwwroot/wzbcmc.cn` 与 `/www/deploy/wzbcmc-site-*` 需要各自同步（见 `OPERATIONS.md`）。
2. **线上 nginx 用的是派生副本**：`/www/deploy/wzbcmc-seo/*.conf`，**不是**仓库里的原件，也不是 release 里的作者原件。
3. **只在 `/api/` 开 PHP**：站点其余部分必须保持纯静态。`.php` 守卫是 regex location，不是 server 级 `if`（原因见 `OPERATIONS.md` 的坑 2）。
4. **不要在宝塔面板 UI 里改这个站点的「流量限制」**：面板会用它自己存的值覆盖 `limit_conn` / `limit_rate`（见坑 6）。
5. **地图是静态快照**：建筑更新后必须重跑渲染 → 重新打包 → 上传，站点不会自动更新。

## 后端快照与一致性边界

- GET servers 与 weather 从站外文件读取，采集失败不更新时间。前者按观测年龄裁剪公共缓存，后者取 60 秒、观测新鲜度、到期和昼夜切换中的最短剩余时间。页面可自行忽略 stale 或时钟兜底。
- GET skin-stats 冷填充在单机非阻塞锁内复查。响应只含 stats，公共缓存期限不晚于文件到期或查询后 300 秒。并发读未取得锁且无结果时返回 503。
- 领取仍为只读查询。限流按 IP、学号和全站分步执行，无变化的拒绝不重写分片。文件锁与原子替换依赖本机单一私有目录，不是多主机协调协议。
- 发码仅限站外 CLI。预检、命名锁和事务内核验共同约束写入。数据库提交与本地账本无法组成单一事务，有未决标记时先只读对账。
- 接口字段与媒体类型以 [OpenAPI](../apps/web/public/openapi.json) 为准。预览工具只提供静态文件，不把表单请求转发给线上服务。
