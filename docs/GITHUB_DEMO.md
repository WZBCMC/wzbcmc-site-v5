# GitHub上传：Demo 01

> **文档状态：已过时（Demo 阶段原文）**
>
> 本文描述上游的"干净导出 → 单独建仓"流程（`npm run export:github`）。本项目**未采用**这条路：
> 我们直接维护完整仓库并推送到**私有仓库** `YimingZhanshen/wzbcmc-site-v2`，保留完整 Git 历史、
> API 实现与地图制品。因此：
>
> - 文中"导出不含 API 实现 / 地图大包"**不适用**；
> - 文中"确认媒体授权后再考虑 Public"已被 **2026-09-20 的决策**取代（见 [../ASSET_RIGHTS.md](../ASSET_RIGHTS.md)：接受现状）；
> - 文中由 Actions 产出轻量 Artifact 的流程**未使用**（部署是手工的，见 [OPERATIONS.md](OPERATIONS.md)）。
>
> 当前的分支与仓库策略见 [OUR-CHANGES.md](OUR-CHANGES.md) 第一节。
> **仍然适用**：不要把导出目录之外的文件 `git add` 进去；不要在 remote URL 里写 Token；
> 不要盲目 force-push 或删除历史。

## 选择正确目录

使用干净导出的 `github-source/`（或你指定的导出目录），不是工作区根目录、现有 `source/.git`、完整部署包或地图release。

导出白名单为apps/web、infra/demo、本文及部署文档、根README/package.json/素材说明、Demo CI。它没有旧PHP/Vue工程、API实现、地图大包、私密配置或原Git历史。安全扫描只检查本次文件及已知模式，并非完整历史审计或公开授权证明。

## 上传前检查

1. 推荐新建 **Private** 仓库；确认媒体授权后再考虑Public。
2. 在导出根目录执行Node24构建：
   ```bash
   npm ci --prefix apps/web
   npm run check
   npm test
   npm run build
   ```
3. 查看EXPORT_MANIFEST.json，确认gitHistoryIncluded、legacyCodeIncluded、apiIncluded均为false。
4. 确认没有.env、私钥、密码、真实名单、邀请码或地图大包。不要用`git add`把导出目录之外的文件加进去。

## 新仓库示例（由用户执行）

```bash
cd <干净导出的github-source目录>
git init -b main
git add .
git status --short
# 再检查暂存文件；下列命令不会由助手自动执行
git commit -m "Demo 01: deployable static preview"
git remote add origin <你的GitHub仓库URL>
git push -u origin main
```

不要在remote URL中写Token。通过GitHub CLI、系统凭据管理器或SSH代理登录，不在聊天/仓库保存凭据。

若必须沿用现有仓库，不要盲目force-push或删除历史。先审查已有历史与协作者分支，再决定新分支/新仓库迁移；导出不自动清理旧仓库的历史敏感文件。

## Actions与地图

推送后`.github/workflows/demo.yml`执行npm ci、依赖审计（moderate及以上阻断）、类型检查、单测、静态打包，上传 `wzbc-demo-01-static-no-maps` Artifact；没有自动部署生产任务，所需权限仅contents:read，无部署Secrets。

CI Artifact是轻量Demo；地图入口诚实提示资源未提供，不会请求不存在的瓦片。完整包由本地 `package:demo --maps ...` 生成，作为受控服务器部署附件传输，不直接提交Git（约数百MB且包含素材授权门禁）。Actions保留Artifact14天，不应当长期制品仓库。
