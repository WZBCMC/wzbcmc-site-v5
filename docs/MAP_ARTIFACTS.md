# 047-v8 当前接线

Node 24。先在 apps/web 执行 npm ci 安装锁定版 Three.js 等依赖。仓库里的 map-artifacts 是冻结的旧 047，只用于回归校验。现代地图不从此目录加载，源代码仓只存离线工具和 infra/maps/release.json 的批号、数量、摘要。新制品请走独立文件存储。不要把成品或回退包加入 Git。

047-v8 的 [正北垂直俯视瓦片与点选图](../infra/maps/offline/FORMAT.md#正北垂直俯视层) 沿用 `oblique/` 路径。四天色共用 10240 × 8192 原大画布、1280 × 1024 点选图和 20 个锚点。首屏图为 640 × 512，L0 最右片只有左侧 256 列有效。接入方应按元数据的矩形宽高和正交矩阵绘制，保留基础平面图与 3D 数据。请求携带 `?v=047-v8`，预览和两份 Nginx 模板对 `oblique/` 返回 `no-cache`，允许 ETag 重新验证。此处只说明数据包契约，页面接入与部署需单独确认。

1. 按 [构建说明](../infra/maps/offline/README.md) 复现。新批次先完成双轮逐文件比对，再从生成的外置 SHA256SUMS 计算 SHA-256 更新 release.json。改变数据必须更新批号及相关契约，防止复用不可变 URL。
2. 从仓库根运行 node infra/maps/verify-artifacts.cjs <包根>。包根直接包含 manifest.json，不含上级目录或外置摘要。CI 在无制品环境运行 npm run maps:test 和 node infra/maps/verify-artifacts.cjs --archive map-artifacts。CI 不替代实包验收。
3. 正式构建设 PUBLIC_DEPLOYMENT_MODE=integrated，API 开关由部署者明确指定。运行 npm run package:demo -- --maps <包根> --output <全新仓外目录>。Astro 直接输出到新目录的 wwwroot，两个地图页面和静态数据合并，重名文件拒绝覆盖。没有 --maps 时可构建纯网页。单独预览用 node infra/demo/preview.cjs <wwwroot> <闲置端口> [--maps <包根>]。设置 CAMPUS_TEST_ROOT 和 CAMPUS_TEST_MAPS 后跑 npm run maps:test 可复核真实页面、二进制、缓存及两种挂载方式。
4. 正式站审核 infra/nginx/demo-locations.conf，独立演示站用 infra/demo/nginx-locations.conf。确认 http_gzip_static_module、ngx_brotli_static 已启用，缺 Brotli 时先关闭 brotli_static 并验证 gzip。先 nginx -t 再检查真实代理返回的 Vary、Content-Encoding、ETag、no-cache 和版本缓存。shell/campus.bin 自带 deflateRaw，按原件交给客户端。保持站点限流和既有 API include 不变。
5. 从空目录构建，页面、_astro、数据和服务器路由按同一批原子切换，回退时整体恢复，禁止只换旧 047 的 campus-maps 覆盖新页面。不要复制历史运行时到新目录。先验收四种天色、首屏、无数据与无 WebGL 回退。

---

以下为旧站历史记录，仅用于追溯，不作为当前发布命令。

# 047：完整地图制品入库与替换

> **文档状态：部分过时**
>
> 047 的制品**已实际部署上线**（2026-09-20）。因此末段"本次只上传任务分支并提交 PR、
> 不直接更新 demo-01、不执行生产目录替换或 Nginx reload"**已失效**。
>
> - 部署与核对记录：服务器 `/www/deploy/wzbcmc-site-*/map-artifacts-047/DEPLOY-RECORD.md`
> - 本次替换的实际结果与验收：见服务器侧记录及 [OPERATIONS.md](OPERATIONS.md) 第四节场景 C
>
> **其余内容仍然有效**，尤其是：「**只整体替换网站的 `campus-maps` 目录，不覆盖官网根目录、API 或其他人的文件**」
> 与「**不要叠加复制**（否则已删除的 A/B 区或 LOD3 旧瓦片会残留）」这两条，是部署地图的准确依据。

本轮用户明确要求将实际地图资源上传GitHub，并沿用“新分支 → PR → GitHub冲突/CI检查 → 等待审查”的流程。此决定替代046的“地图大包不进Git”限制；游戏存档、备份、运行时与私人数据仍然不上传。

## 文件位置

```text
map-artifacts/
  campus-maps/
    2d/                     # 完整二维客户端与瓦片
    3d/                     # 完整三维客户端、贴图与瓦片
  static-release.json
  SHA256SUMS
  reports/
    optimization-report.json # 046组合管线的裁剪/优化参数汇总，不是新性能测量
    crop-summary.json
    squaremap-crop.json
    source-equivalence.json
    crop-manifest.json       # 046三维详细裁剪清单
```

资源取自已验证的046-main-only-balanced完整制品，7777个地图文件；加发布清单为249,000,432 bytes（不含本次附带报告/校验表）。保留最大主区7502块高精度，A/B独立区及混装LOD3已移除；192/900/resolution1、gzip、验证缓存和旧偏好一次迁移均保持。不重新渲染，不新增玩家实时链路。

文件直接进入Git，没有LFS占位符。最大单文件约1.30MB，没有达到GitHub普通Git单文件100MiB限制；整个克隆/ZIP仍为数百MB，后续反复更新会增加Git历史体积。`.gitattributes` 禁用此目录自动换行转换，保证Windows/Linux获取的字节与SHA一致。校验表是完整性检测，不是签名或授权证明。

## 校验与现有打包流程

```bash
node infra/maps/verify-artifacts.cjs map-artifacts
npm ci --prefix apps/web
npm run package:demo -- --maps map-artifacts --output ../wzbc-with-maps-047
```

输出目录必须全新且在仓库外。打包工具只将 `campus-maps/` 放入wwwroot，报告不会进入网站根目录。保留既有PUBLIC_DEPLOYMENT_MODE、状态与邀请码API开关；不要用默认Demo模式全站包覆盖现有integrated生产站。纯源码 `export:github` 仍有意不含地图大包；需要完整仓库应使用Git clone或GitHub源码ZIP。

## “覆盖旧地图”的准确范围

检查时最新demo-01基线为 `ff4b7aba188e6eaa0bbc5106b93cbd0d84a41e58`，仓库没有跟踪旧campus-maps文件。因此此PR是加入完整制品，不是删除仓库里不存在的旧瓦片。浏览器路径仍为 `/campus-maps/2d/` 和 `/campus-maps/3d/`。

**实际部署时只整体替换网站的campus-maps目录，不覆盖官网根目录、API或其他人的文件。** 推荐步骤：

1. 在新release目录中放入完整制品并核对SHA，先检查Nginx路径和gzip响应。
2. 保留现有campus-maps作为回滚备份，再把已验证的新campus-maps目录切换到同名位置。若托管平台只能同步，删除操作必须严格限于已确认的地图目录，并先备份；不要对整个wwwroot使用删除同步。
3. 不采用“只复制同名文件覆盖”的叠加方式；这样会留下已删除的A/B区或LOD3旧瓦片。若把旧文件混入制品，校验器会拒绝额外文件。
4. 处理地图相关CDN/浏览器旧缓存，并复核主区、A/B原坐标、二维/三维、gzip/304/204和玩家阻断；需要回滚时切回旧地图目录。

本次只上传任务分支并提交PR，不直接更新demo-01、不自动合并、不执行生产目录替换或Nginx reload。GitHub“无冲突”不等于CI通过或可直接部署。地图专用workflow只读取制品、运行校验器单测并核对全部SHA，不部署；既有全站CI保持原样。
