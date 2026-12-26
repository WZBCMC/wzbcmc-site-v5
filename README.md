# WZBC MC · 温州商学院 Minecraft 社团官网

`wzbcmc.cn` / `www.wzbcmc.cn` 的源码。**已上线**（2026-09-20 起，公网正式站点，非 Demo）。

形态：**Astro 静态多页站**（`apps/web/`）+ **同站 PHP API**（`infra/api/`，当前源码 4 个端点，天气待部署）。
运行时服务器只需 Nginx + PHP 8.1（**仅 `/api/` 用**）；构建需要 Node 24。

> **接手维护请从 [docs/ 维护者手册](docs/README.md) 开始。**
> 最该先读的两篇：[我们相对上游改了什么](docs/OUR-CHANGES.md)、[构建 / 部署 / 回滚 / 排障](docs/OPERATIONS.md)。

---

## 常用命令

```bash
npm ci --prefix apps/web        # 安装依赖（交付流程统一 Node 24 LTS）
npm run check                   # astro check（TypeScript 诊断）
npm test                        # Vitest
npm run preview                 # 本地预览 dist/
```

### 生产构建（上线必须用这条）

```bash
PUBLIC_DEPLOYMENT_MODE=integrated \
PUBLIC_STATUS_API_ENABLED=true \
PUBLIC_INVITE_API_ENABLED=true \
PUBLIC_INVITE_RECEIPT_ENABLED=true \
PUBLIC_INVITE_APPLICATION_ENABLED=true \
  node -e "require('./infra/demo/build.cjs')(true)"

node infra/seo/optimize.cjs apps/web/dist      # SEO 后处理，绝对不要跳过
node infra/seo/indexnow.cjs                    # 可选：通知 Bing 等引擎来抓
```

**三个容易踩的点**：

1. `npm run build` 走的是 **Demo 模式**（不发 API 请求、地图入口关闭）。上线必须用上面的 `integrated` 写法。
2. **第 2 步不能省**。所有 `title` / `canonical` / OG / JSON-LD / `sitemap.xml` / `robots.txt` 都由 `optimize.cjs` 生成，跳过就等于没做 SEO。
3. **校外申请有自己的两个开关**（上面最后两个），不写就是关。后端没准备好之前先不要加，顺序见 [docs/OPERATIONS.md](docs/OPERATIONS.md) 的「校外申请上线与停用」。

打包与部署的完整链路见 [docs/OPERATIONS.md](docs/OPERATIONS.md)。

---

## 目录

| 路径 | 内容 |
| --- | --- |
| `apps/web/` | Astro 应用（`src/pages/` 下 12 个官网页面，另有 2 个地图页） |
| `infra/demo/` | 构建 / 打包 / 导出 / 预览脚本（上游） |
| `infra/seo/` | SEO 后处理 + IndexNow 提交器（我们新增） |
| `infra/api/` | 同站 PHP API，当前源码 4 个端点，天气待部署（我们新增） |
| `infra/nginx/` | nginx 配置片段，含旧路径收敛（我们新增） |
| `infra/maps/` | 地图准备与校验（上游） |
| `map-artifacts/` | 地图制品，约 249MB，**进 Git** |
| `docs/` | 维护者手册（8 份，另有 1 份已过时）+ 上游设计文档（5 份） |

---

## 文档地图

| 文档 | 状态 |
| --- | --- |
| `docs/README.md`、`ARCHITECTURE`、`OUR-CHANGES`、`FRONTEND-V3`、`HERO-MEDIA`、`OPERATIONS`、`INFRASTRUCTURE`、`ROADMAP` | **当前有效** —— 维护者手册 |
| [`docs/FRONTEND-V2.md`](docs/FRONTEND-V2.md) | **已过时** —— 前端第二版的说明，已由 `FRONTEND-V3` 取代 |
| [`docs/DEPLOY_DEMO.md`](docs/DEPLOY_DEMO.md) | **已过时** —— Demo 阶段的独立内测站部署方案；实际采用的是直接替换主域，且现在有真实 API |
| [`docs/GITHUB_DEMO.md`](docs/GITHUB_DEMO.md) | **已过时** —— 描述上游的"干净导出"流程，本项目未采用（直接维护完整仓库 + 私有远程） |
| [`docs/MAP_ARTIFACTS.md`](docs/MAP_ARTIFACTS.md) | **部分过时** —— 047 已实际部署上线；文中"本次未执行部署"的段落已失效 |
| [`docs/BLUEMAP_046.md`](docs/BLUEMAP_046.md) | **历史记录** —— 046 的地图裁剪说明 |
| [`apps/web/README.md`](apps/web/README.md) | **已过时** —— Demo 阶段的开发日志式说明，含多处与现状相反的描述 |
| [`ASSET_RIGHTS.md`](ASSET_RIGHTS.md) | **有效** —— 含 2026-09-20 的授权决策记录 |
| `infra/api/README.md`、`infra/nginx/README.md`、`infra/seo/README.md` | **当前有效** —— 组件级细节 |

> **上游文档一律保留原文**，因为它记录了**设计意图与当时的取舍**（例如地图为什么原本打算走独立子域）。
> 每篇顶部都有统一的「**文档状态**」块，说明哪些内容已被现状取代、当前事实以哪篇为准。

---

## 素材与授权

见 [ASSET_RIGHTS.md](ASSET_RIGHTS.md)。关键结论：WZBC 标志与五张校园复建图由社团自行提供、用于非商业的社团官网，
项目负责人已于 2026-09-20 确认**接受现状**，不再作为待办跟踪。

---

## 与上游的关系

上游作者（社长 `Dr-jesper`）仍在推进 `demo-01` 分支，本仓库在其之上做了大量改动。
**合并上游更新前请先读 [docs/OUR-CHANGES.md](docs/OUR-CHANGES.md)** —— 那里列了会被静默破坏的三处内容。
