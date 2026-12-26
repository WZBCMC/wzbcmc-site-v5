# 047-v8 校园地图离线工具

在空的独立工作目录运行 Node 24。SITE 默认为当前官网根，可显式指向只读官网根，SOURCE 指向含 SHA256SUMS 的冷备份。复用本机受信的官网 sharp 和 TypeScript，项目 TS 数据会在 Node VM 中执行。预留 12 GB 临时空间。运行 node <工具目录>/build.cjs --double。离线脚本保留 raw-1、raw-2 中间文件、两个成品目录及外部 SHA256SUMS。仅发布 dist-campus-map 内容，切勿发布中间目录、SHA 表或备份。任何错误停止发布。

流程为源校验、全域扫描、玻璃可视射线、安全扩展、分块编码、轻壳、PNG/原始像素和双份预压、无剔除深度对照、外立面抽检、解码全量逐面比较、两次产物 SHA 比较。独立复核用 node <工具目录>/verify-artifacts.cjs raw-1 dist-campus-map comparison。样片和全区同批，前端契约见 FORMAT.md。

批号来自 `../release.json`。每轮在发布基础资源后由 `oblique.cjs` 解码全区高清块，按原始贴图首帧烘焙四天色正北俯视图。`oblique-shadow.cjs` 预计算整个校园的高度、日照、夕照和天空遮蔽，`oblique-spill.cjs` 只采集灯表和区块里有亮度依据的真实光源。每次裁剪复用同一套全区数据。程序按水平带做深度测试，整幅成像后切片，编码前回拼逐字节检查。每个缩小级别都直接积分 L3 线性光预乘像素。复核会解码所有 WebP，检查四天色透明度、地面覆盖、点选图、清单和两轮全包摘要。变更光照时同步核对主站 `src/lib/map/light.ts` 的窗组比例和雨天参数。

在仓库根运行 `npm run maps:test` 或 `npm --prefix apps/web run maps:test`。实包复核另设 `SOURCE`、`CAMPUS_TEST_MAPS`（成品根）、`CAMPUS_TEST_ROOT`（带图打包的 wwwroot）、`CAMPUS_TEST_RAW`（首轮 raw-1 的绝对路径）。这会增加真实双挂载、点选与透明度、三食堂原大跨片独立渲染比对，并单独执行旧的 60 机位 `oblique.test.cjs`。

单独预览用 node <infra>/demo/preview.cjs <静态站目录> <闲置端口> --maps <包根>。Nginx 示例的地图 location 需要加载 ngx_brotli_static 和 http_gzip_static_module，缺少 Brotli 模块时先注释 brotli_static on 并执行 nginx -t。按 manifest 路径协商内容编码，预压副本和原文件一起原子切换。分块可长缓存，其余资源重新验证。上线前需独立验证实际模块顺序和缓存代理的 Vary、Content-Encoding、Range 行为。保持现有站点限速配置。
