# 我们相对上游的改动清单

> **这份文档存在的唯一理由**：上游作者（社长）**仍在持续推代码**。如果你拿到别人推的新版本，
> 你需要一眼看出"哪些是他们改的、哪些是我们加的、合的时候哪里会冲突"。
> 没有这份文档，下一个人只能靠 `git diff` 猜。

## 一、分支与来源

| 分支 | 谁 | 内容 | 状态 |
| --- | --- | --- | --- |
| `main` | 我们（早期） | 第一、二代站点（Vue 前端 + PHP API） | 保留 |
| `demo-01` | **上游作者 Dr-jesper** | Astro 第三代站点 | **所有我们的分支都从它分出** |
| `seo-01` | 我们 | SEO 后处理层 | 已合并 |
| `feature-01` | 我们 | 三个功能接入（状态/邀请码/统计） | 已合并 |
| `docs/asset-rights` | 我们 | 素材授权决策记录 | 已合并 |
| `sync-046` | 我们 | 移植上游 046 的地图 location 修正 | 已合并 |
| `content-01` | 我们 | 备案号/隐私告知/友链/图标/校内入口/宝塔放行 | 已合并（含全部后续内容改动） |

仓库：私有仓库 `YimingZhanshen/wzbcmc-site-v2`。

---

## 二、`infra/nginx/demo-locations.conf` —— **六处有意偏离上游，合代码时绝不能覆盖**

这个文件是**从上游 `nginx/demo-locations.conf` 派生的副本**。上游那份放在 release 里、保持原样、**线上不 include**。线上 include 的是我们这份。

| # | 偏离 | 为什么 | 后果（若被覆盖） |
| --- | --- | --- | --- |
| 1 | **移除 `add_header X-Robots-Tag "noindex, nofollow"`** | 上游是给内测用的安全默认 | 全站被三处 noindex 重新关死，SEO 归零 |
| 2 | **`.php` 守卫从 server 级 `if` 改成 regex location** | server 级 `if` 在 rewrite 阶段执行，会把旧版 `try_files` 产生的 `/api/index.php` 内部跳转一起 404 | 整个 API 失效 |
| 3 | **移除 `/api/` 的 503 占位** | 上游 demo 阶段没有后端 | API 返回 503 |
| 4 | **CSP `frame-ancestors` 放行 `http://150.158.12.29:10000`** | 宝塔「热力图」要在后台 iframe 预览页面 | 热力图预览为空白 |
| 5 | **新增 `charset utf-8;`** | 静态响应的 `Content-Type` 原本只有 `text/html`、没有 charset；按 HTTP 规范 `text/*` 无 charset 时接收方可按 ISO-8859-1 处理，Bing 的 URL 检查与部分社交平台抓取器就是这样，会把 UTF-8 的 `og:title` 显示成乱码（`温州商学院` → `æ¸©å·å¦é¢`） | 分享卡片与 Bing 预览里的中文变乱码 |
| 6 | **`/invite-result` 与 `/invite-result.html` 两条精确映射** | 校外申请的私密链接没有 `.html` 后缀；只认这两个地址，不缓存、不带 Referer、不收录。响应头靠 server 级变量改，location 里写 `add_header` 会丢掉全部安全头 | 已经发出去的私密链接全部 404 |

另外还有一条**保留**：`X-Frame-Options: SAMEORIGIN` 不动（实现了 `frame-ancestors` 的浏览器会忽略它）。

---

## 三、完全由我们新增的部分

| 路径 | 是什么 | 组件文档 |
| --- | --- | --- |
| `infra/api/` | 同站 PHP API（3 个端点 + lib） | `infra/api/README.md` |
| `infra/seo/` | SEO 后处理 `optimize.cjs`、IndexNow 提交器、nginx 变体 | `infra/seo/README.md` |
| `infra/nginx/legacy-redirects.conf` | 旧路径 301/410 收敛 | `infra/nginx/README.md` |
| `apps/web/src/pages/school.astro` | 校内常用入口页 | 本手册 |
| `apps/web/src/pages/launcher.astro`、`components/LauncherShot.astro`、`lib/launcher.ts`、`styles/launcher.css` | 启动器介绍与下载页 | `FRONTEND-V3.md` 第十七节 |
| `apps/web/src/components/SkinStats.astro` | 皮肤站统计 + 活跃头像 | — |
| `apps/web/src/scripts/invite.ts` | 校内名单领取的表单逻辑 | — |
| `apps/web/src/pages/invite-result.astro` | 校外申请的结果页 | `FRONTEND-V3.md` 第十六节 |
| `apps/web/src/lib/application.ts`、`scripts/apply.ts`、`receipt.ts`、`copy.ts` | 校外申请：接口约定、申请表单、结果页、复制按钮 | 同上 |
| `apps/web/public/assets/logo-mark.png` 等 4 个图标 | 从 1714×1714 原图生成的小尺寸图标 | — |
| `apps/web/public/<key>.txt` | IndexNow 归属证明 | `infra/seo/README.md` |
| `docs/`（本手册 6 份） | 维护者手册 | — |

---

## 四、`apps/web/src` 的逐文件改动

> 上游若在这些文件上推新版本，需要**逐处确认**，不能整文件覆盖。
>
> **前端第二版、第三版（分支 `feat/frontend-v2`，2026-12-23 至 24）重写了本节的大部分文件**，旧的七个样式表和 `CampusCarousel.astro` 已被取代，
> 上游对它们的改动不能直接合，见 [FRONTEND-V3.md](FRONTEND-V3.md) 第九节。`infra/demo/preview.cjs` 也有一处改动：支持 MP4 / WebM 和分段读取，Safari 才能播放首屏视频。
> 下表标「高」的几处约束都还在：同站地图入口、备案号、邀请码隐私告知、可配置的部署模式。

| 文件 | 改了什么 | 冲突风险 |
| --- | --- | --- |
| `lib/demo.ts` | 新增 `inviteApiEnabled`、`inviteReceiptEnabled`、`inviteApplicationEnabled`；`statusApiEnabled` 保持"仅 integrated 模式 + 显式开关"语义 | 中（上游可能改开关语义） |
| `lib/services.ts` | 删掉随子域方案废弃的 `map2d` / `map3d` | 低 |
| `components/MapChoices.astro` | 地图入口**保持同站** `/campus-maps/`，不走 `map.`/`3dmap.` 子域 | **高**（上游设计是子域） |
| `components/MapDialog.astro` | 弹窗说明改同站措辞 | 中 |
| `pages/maps.astro` | 页首说明改同站措辞 | 中 |
| `components/SiteFooter.astro` | 删「Demo 01 · 静态预览」；加**备案号**、温商官网、校内入口；`.wrap.footer-legal` 保持居中 | **高**（备案号是法规要求，不能丢） |
| `components/SiteHeader.astro` | 页头 logo 从 1714px 原图改用 `logo-mark.png` | 低 |
| `layouts/Layout.astro` | `rel="icon"` 指向 `favicon-32.png` 并声明 `sizes`；**接入 Microsoft Clarity**（见下方注意） | 低 |
| `pages/index.astro` | 正文补「我的世界」「温商MC」；8 处轮播 alt 补「温州商学院」；hero logo 换 `logo-mark-512.png`；锚文本关键词化 | 中 |
| `pages/campus.astro` | lead 补「《我的世界》」；5 处 alt 补「温州商学院」 | 低 |
| `pages/invite.astro` | **启用「名单内领取」表单**；新增**隐私告知卡**；右侧是**校外申请表单**，告知里有对应的「校外申请资料」一条 | **高**（隐私告知是合规项） |
| `pages/join.astro` | 三处文案纠偏（删掉"不收集姓名学号"这类失实句）；新增「相关站点」三卡；新增校内入口区块 | 中 |
| `pages/school.astro` | 全新页面 | — |
| `components/SkinChoices.astro` | 服务卡片文案随 `inviteApiEnabled`、`inviteApplicationEnabled` 切换 | 低 |
| `components/ServerDialog.astro` | 页脚说明随 `statusApiEnabled` 切换 | 低 |
| `components/ServerDirectory.astro` | 占位文案「待接入」→「查询中」 | 低 |
| `components/HomeServers.astro` | 同上；底部锚文本 →「服务器连接说明」 | 低 |
| `scripts/server-status.ts` | 未知态 MOTD 文案「暂未接入或状态不可用」→「未取到状态，不代表离线」 | 低 |
| `infra/demo/build.cjs` | 部署模式与开关改为**可配置**；页面断言列表加 `school`、`invite-result`、`launcher`；校外申请的两个开关，只开申请不开查询会报错；第三方声明加上标题字体和像素字体的许可 | **高**（上游可能重写构建脚本） |

> **注意 Microsoft Clarity（第三方行为分析）**
>
> 统计是**前端源码自己带的**，不是服务器或 Cloudflare 注入的：`apps/web/package.json` 依赖 `@microsoft/clarity`（提交 `74e8a09` 加入），
> 初始化写在 `components/Analytics.astro`，由 `Layout.astro` 引入，项目 ID `yldlqn6v2e`。
> 两处刻意的约束，改动前先看这里：
>
> 1. **只在生产构建初始化**（`import.meta.env.PROD`），`astro dev` / `preview` 不跑，避免把本地浏览混进统计数据。
> 2. **邀请码页不放这段代码**。`pages/invite.astro` 给 `Layout` 传了 `analytics={false}`，构建出来的网页和它引用的脚本里都没有 Clarity
>    （2026-12-24 以前是把代码放进去、打开后再按网址判断，换一种网址写法就可能漏过去）。那一页会采集**姓名与 11 位学号**，
>    而页面上的隐私告知写明「不会泄露给第三方」。不初始化 = 不会注入 `clarity.ms` 的脚本 = 该页零第三方请求。
>    **要把邀请码页纳入统计，必须先改那一页的隐私告知，如实披露第三方分析工具。**
>
> 另外：Clarity 的脚本由 Astro 内联进其余每个页面（约 800 字节），不是独立文件；`clarity.ms` 的加载由它自己异步发起。
> `apps/web/tests/privacy.test.ts` 会检查邀请码页有没有关掉统计。
> 申请结果页 `pages/invite-result.astro` 同样传了 `analytics={false}`。这两页还在网页里写了内容安全策略，外站脚本和请求会被浏览器拦下。
> 站点前面的 Cloudflare 会往所有公开页面（包括邀请码页）另外加几段自己的脚本，不在构建产物里，要关得去 Cloudflare 后台。

---

## 五、根目录与文档

| 文件 | 改动 |
| --- | --- |
| `ASSET_RIGHTS.md` | **只追加**一段决策记录（原始表格与结论一字未改）——见下方"注意" |
| `docs/` 上游 4 份 | **未改动** |
| `docs/` 新增 6 份 | 本手册 |

> **注意 `ASSET_RIGHTS.md`**：上游那份表格里有两行标着"需项目负责人确认"。我们追加的决策记录表示
> **已确认接受现状**（仓库私有、该文档本身不构成开源授权）。如果上游重写这个文件，那段决策记录会丢，
> 而"校园素材授权由谁确认过"这件事就没有书面依据了。

---

## 六、不在 Git 里的服务器侧改动

这些改动**没有版本控制**，只存在于服务器上。改动前务必先备份（`OPERATIONS.md` 有命令）。

| 位置 | 改动 |
| --- | --- |
| vhost `wzbcmc.cn.conf` | 关 PHP、`index index.html`、`error_page 404 /404.html`；加三段 include（legacy / demo-locations / api-locations）；主机规范化 301；`limit_conn perip 15 → 300`、`perserver → 2000`、`limit_rate 1024k → 0` |
| `/www/deploy/wzbcmc-seo/` | 三个 conf 的派生副本（线上实际 include 的） |
| `/www/deploy/wzbcmc-api/` | `cache/` `logs/`（含 `claim-YYYY-MM-DD.log`，0600），在站点根目录**之外** |
| `/www/wwwroot/wzbcmc.cn/` | 站点根（静态文件 + `api/` + `campus-maps/` + IndexNow key） |
| 缓存/日志权限 | `www:www`；`cache/` 与 `logs/` 不可被 Web 访问 |

---

## 七、上游推新版本时怎么合（按顺序做）

1. **先看 `docs/` 上游那 4 份有没有变** —— 变了说明上游改了设计意图，先读懂再合。
2. **逐文件对照第四节的表** —— 标了"高"的文件**必须人工逐处确认**，不要 `git checkout --theirs`。
3. **特别检查三处"会被静默破坏"的东西**：
   - `infra/nginx/demo-locations.conf` 的六处偏离（第二节）
   - `ASSET_RIGHTS.md` 的决策记录
   - `apps/web/src/pages/invite.astro` 的隐私告知
4. **上游若改了 `infra/demo/build.cjs`**：核对"部署模式可配置"和 `school`、`invite-result`、`launcher` 页面断言是否还在。
5. **合完必须走一次完整构建 + 部署 + 回归**（`OPERATIONS.md` 的验收清单），光看 diff 不够。

---

## 八、我们做过的、**有意不接受**上游方案的地方

| 上游方案 | 我们的做法 | 理由 |
| --- | --- | --- |
| 地图走 `map.` / `3dmap.` 独立子域 | 同站 `/campus-maps/` | 省一份 255MB、少两套 nginx 配置；语义上也更顺 |
| `demo.wzbcmc.cn` 单独部署 | 直接上主域 | 当时决策是接受功能倒退与数据风险，直接替换 |
| 全站 `noindex` + `X-Robots-Tag` | 全部解除 | 正式官网站点，必须能被收录 |
| `campus-entry.js` DOM 注入地图入口 | 不做（同站原生页面承载） | 那次子域方案没采用，注入脚本也就没上 |
