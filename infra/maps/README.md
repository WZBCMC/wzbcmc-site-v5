# 047-v8 校园地图

发布使用独立数据包，CI 保留旧档校验。全区包包含基础平面图、四天色正北垂直俯视图和 3D 数据。四天色共用 10240 × 8192 的原大画布，按矩形有效范围拼接。参见 [接线手册](../../docs/MAP_ARTIFACTS.md)、[离线构建](offline/README.md)、[格式](offline/FORMAT.md)。

## 历史工具 · BlueMap / Squaremap 主区域构建（046）

本工具只改变独立地图制品，不构建/改写官网页面、API、邀请码或 Skin 功能。原始地图和世界不原地删除。

### 复核旧制品

Node 24，无新增第三方依赖。从仓库根运行，输出必须是全新的目录（父目录须存在）：

```bash
npm run maps:test
npm run maps:prepare -- ../verified-static-wwwroot ../maps-main-046
```

输入根目录须包含 `campus-maps/2d/` 和 `campus-maps/3d/`，3D 必须是已关闭实时玩家的 BlueMap 5.16 静态副本，例如此前验证的 Demo wwwroot。请使用**尚未插入045偏好迁移脚本**的原始静态副本，避免重复优化。未知版本、坐标格式、几何比例、LOD共享冲突或非法PNG会停止构建，不猜测。

`prepare.cjs` 按顺序裁剪3D→应用045平衡档/预压缩→同步裁剪2D→生成 `static-release.json`，旧产物仅作复核，不能交给当前打包器。不改变既有 `PUBLIC_DEPLOYMENT_MODE`、状态API/邀请码开关；素材决策继续遵循仓库 `ASSET_RIGHTS.md`，不要用旧导出包覆盖协作者文件。

## 明确保留和移除什么

- 按32方块高精度瓦片四邻接分组，保留唯一最大连通分区，并验证参观起点在其中。
- 当前数据最大分区7502块；另两块分别440块和304块，对应区域A（5072,5064）与B（-1000,3360）。主区高精度文件不重新编码。
- 低精度1、2级只保留与主区相交的瓦片；两级如与副区混合则拒绝自动裁剪。第3级混合了多个区域，删除并把 `lodCount` 改为2，**不是删除主区全部LOD**。
- 2D保留原有缩放级别；共用的粗PNG按主区范围清空副区像素的全部RGBA通道，不只是隐藏标记或降低透明度。当前坐标契约：512px RGBA8非交错PNG、原生最大级3，一块在最大级对应一像素。
- 两张地图均移除A/B标记，只保留主世界地图配置，不携带玩家JSON/头像、其他维度地图或脚本后台文件。
- 最终平衡档：高精度192/上限300、低精度900/上限4000、resolution1、zoom5–6000；保留初始视角、主题、较低用户偏好和迁移后的手动选择。
- 地图源副本若已变动，构建会校验并拒绝把并发变化当成功产物；失败目录不要发布，请使用新的输出路径重建。

## 缓存与部署边界

`infra/demo/nginx-locations.conf` 的改动仅限地图location：文本与gzip-only资源、`Vary: Accept-Encoding`、验证缓存、精确空瓦片204、真实缺失脚本/配置404及玩家gzip路径拒绝。保留原站点级策略和API片段，**不要把完整旧模板覆盖到已有生产server**。

稳定URL使用 `no-cache` 与ETag/Last-Modified，不使用30天immutable。删除后的地图仍需完整发布新制品并处理目标CDN/旧客户端缓存；不要把目录“叠加复制”到旧目录，否则已经移除的瓦片仍可能留在服务器。使用新release目录验证后切换，回滚保留旧release。

047用户新授权：完整静态地图及精选裁剪/优化报告加入 `map-artifacts/`，用新分支提交PR，不直接推送目标分支。Minecraft存档、Java/Nginx运行时、备份与其他本机QA仍不进入Git。获取、校验和替换方式见 [地图制品说明](../../docs/MAP_ARTIFACTS.md)。本流程不下载Minecraft资源、不重渲染、不启用实时玩家，也不部署生产。

## 单独调用（用于审核/分步操作）

```bash
node infra/maps/crop-main-region.cjs SOURCE_3D NEW_CROPPED_3D REPORT_OUTSIDE_WEBROOT.json
node infra/maps/optimize-static.cjs NEW_CROPPED_3D NEW_OPTIMIZED_3D OPTIMIZATION_REPORT.json
node infra/maps/crop-squaremap.cjs SOURCE_2D NEW_2D NEW_OPTIMIZED_3D
```

审查报告应放在webroot之外。完整生成流程优先使用 `maps:prepare`，它只输出精简的静态发布清单。

世界中的下界、末地目录与网页瓦片是两件事。本轮在存档工作副本中把 `DIM-1` / `DIM1` 移入了本机可恢复备份；主世界region和level.dat哈希不变。此工具不自动删除使用者的游戏存档，不代为接受Mojang条款。
