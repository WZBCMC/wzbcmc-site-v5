<p align="center">
  <img src="apps/web/public/assets/logo-symbol.png" alt="WZBC MC" width="96" height="96">
</p>

<h1 align="center">WZBC-Web</h1>

<p align="center">温州商学院 Minecraft 社团官网，在方块世界里逛校园、看地图、加入社团。</p>

<p align="center">
  <a href="https://www.wzbcmc.cn/"><img src="https://img.shields.io/badge/WZBC%20MC-V5-601986" alt="WZBC MC V5"></a>
  <img src="https://img.shields.io/badge/Astro-7.5.3-BC400D" alt="Astro 7.5.3">
  <img src="https://img.shields.io/badge/TypeScript-5-3178C6" alt="TypeScript 5">
  <img src="https://img.shields.io/badge/Three.js-r188-24292F" alt="Three.js r188">
  <img src="https://img.shields.io/badge/Node.js-24-43853D" alt="Node.js 24">
  <a href="infra/api/README.md"><img src="https://img.shields.io/badge/PHP-API-777BB4" alt="PHP API"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/code-MIT-287A50" alt="源码许可 MIT"></a>
</p>

<p align="center">
  <a href="https://www.wzbcmc.cn/">访问官网</a> ·
  <a href="#校园预览">校园预览</a> ·
  <a href="#站点结构">站点结构</a> ·
  <a href="#本地开发">本地开发</a> ·
  <a href="#集成构建">集成构建</a> ·
  <a href="#文档与授权">文档与授权</a>
</p>

## 校园预览

### 首页的四种天色

首页根据瓯海的天气和时间切换天色，也可以用手动切换按钮选一幅喜欢的风景。

<table>
  <tr><th width="50%">白天</th><th width="50%">黄昏</th></tr>
  <tr>
    <td><img src="apps/web/public/assets/sky/day.webp" alt="白天的校园"></td>
    <td><img src="apps/web/public/assets/sky/dusk.webp" alt="黄昏的校园"></td>
  </tr>
  <tr><th>夜晚</th><th>雨天</th></tr>
  <tr>
    <td><img src="apps/web/public/assets/sky/night.webp" alt="夜幕下的校园"></td>
    <td><img src="apps/web/public/assets/sky/rain.webp" alt="雨中的校园"></td>
  </tr>
</table>

### 校园地图与沙盘

<table>
  <tr><th width="50%">2D 校园地图</th><th width="50%">3D 校园地图</th></tr>
  <tr>
    <td><img src="apps/web/public/assets/maps/map-2d-cover.webp" alt="校园平面地图"></td>
    <td><img src="apps/web/public/assets/maps/map-3d-half.webp" alt="校园三维地图"></td>
  </tr>
  <tr><th>校园俯视图</th><th>校园立体沙盘</th></tr>
  <tr>
    <td><img src="apps/web/public/assets/album/plan-clay.webp" alt="从正上方看校园布局"></td>
    <td><img src="apps/web/public/assets/model/still.webp" alt="校园沙盘静态预览"></td>
  </tr>
</table>

### 校园复建实景

<table>
  <tr><th width="33%">石板大道</th><th width="34%">水景林荫道</th><th width="33%">运动场看台</th></tr>
  <tr>
    <td><img src="apps/web/public/assets/photos/avenue.webp" alt="红砖楼旁的石板大道"></td>
    <td><img src="apps/web/public/assets/photos/channel.webp" alt="水渠两侧的行道树"></td>
    <td><img src="apps/web/public/assets/photos/stand.webp" alt="从运动场望向彩色看台"></td>
  </tr>
</table>

## 站点结构

| 页面 | 入口 |
| --- | --- |
| 可索引页面（10） | 首页、方块温商、校园地图、服务器、启动器下载、加入社团、皮肤站、邀请码、校内入口、常见问题 |
| 全屏地图（2） | `/campus-maps/2d/`、`/campus-maps/3d/` |
| 结果与错误页（2） | 校外申请结果、404。两页均不进入站点地图 |

## 技术架构

Astro 和 TypeScript 生成静态多页站，Three.js 渲染校园沙盘。Nginx 提供网页和地图数据，只有同站的 `/api/` 请求交给 PHP。静态包与 API 分开部署。

### 仓库目录

| 路径 | 用途 |
| --- | --- |
| [apps/web/](apps/web/) | 页面、组件、交互脚本与公开素材 |
| [infra/demo/](infra/demo/) | 构建、打包、导出与静态预览 |
| [infra/maps/](infra/maps/) | 社团自研的离线地图准备与校验工具 |
| [map-artifacts/](map-artifacts/) | 旧版 047 地图归档，供回归校验 |
| [infra/api/](infra/api/) | 同站 PHP 接口 |
| [infra/tools/](infra/tools/) | 状态与天气采集、邀请码导入和预检 |
| [infra/nginx/](infra/nginx/) | 路由、缓存与 API 配置片段 |
| [infra/seo/](infra/seo/) | SEO 后处理与 IndexNow 工具 |
| [infra/tests/](infra/tests/) | 接口契约、后端与预览服务测试 |
| [.github/workflows/](.github/workflows/) | 静态构建、后端离线测试与地图归档校验 |
| [docs/](docs/) | 维护手册与历史设计记录 |

### 同站 API

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/api/v1/servers` | 游戏服务器状态 |
| GET | `/api/v1/weather` | 瓯海天气 |
| GET | `/api/v1/skin-stats` | 皮肤站概况 |
| POST | `/api/v1/invite-codes/claim` | 校内名单核验与邀请码领取 |
| POST | `/api/v1/invite-applications` | 提交校外申请 |
| POST | `/api/v1/invite-applications/receipt` | 通过私密链接查询申请结果 |

请求与响应格式见 [OpenAPI](apps/web/public/openapi.json)。

## 本地开发

使用 Node.js 24，在仓库根目录运行。以下命令适用于 Bash。

```bash
npm ci --prefix apps/web
npm --prefix apps/web run dev
```

日常改页面用开发服务器。另开终端运行类型检查、前端测试和离线测试。

```bash
npm run check
npm --prefix apps/web test
npm run maps:test
node infra/tests/contract.cjs
node infra/tests/preview.cjs
```

默认的 `npm run build` 生成 Demo 静态站，关闭同站 API 和地图入口。联调真实接口时，先按 [API 说明](infra/api/README.md) 配置本地 PHP 和同源路由，再用下方的环境变量启动开发服务器。静态预览服务不会执行 PHP。

## 集成构建

在新的 Bash 终端中设置开关。以下示例启用全部接口，按实际后端能力调整。

```bash
export PUBLIC_DEPLOYMENT_MODE=integrated
export PUBLIC_STATUS_API_ENABLED=true
export PUBLIC_WEATHER_API_ENABLED=true
export PUBLIC_INVITE_API_ENABLED=true
export PUBLIC_INVITE_RECEIPT_ENABLED=true
export PUBLIC_INVITE_APPLICATION_ENABLED=true
```

天气依赖服务器状态开关，可单独设为 `false`。校内领码独立控制。开放校外申请前必须开启结果查询，暂停申请时可以保留查询。

### 只构建网页

在同一终端运行。传入 `true` 会启用地图选项，地图数据仍需单独提供。

```bash
node -e "require('./infra/demo/build.cjs')(true)"
node infra/seo/optimize.cjs "$PWD/apps/web/dist"
```

### 连同地图打包

如需完整静态包，在设置开关后改用下面这组命令。输入独立的 `047-v8` 地图包根目录，目录下应直接包含 `manifest.json`。仓库里的旧归档仅供回归校验。

```bash
read -r -p "地图包绝对路径： " MAP_ROOT
OUT="$(mktemp -d)/release"
node infra/demo/package.cjs --maps "$MAP_ROOT" --output "$OUT" &&
  node infra/seo/optimize.cjs "$OUT/wwwroot"
```

`--output` 必填，目标须在仓库与地图包之外且尚不存在。`--maps` 可选，提供后脚本会先校验地图包。

两种构建都要对生成的网页根目录执行 SEO 后处理，补齐规范网址、分享卡片、结构化数据、站点地图和爬虫规则。打包脚本生成的 `SHA256SUMS` 对应后处理前的文件，分发前需按最终内容重新生成校验清单。

## 文档与授权

- [docs/README.md](docs/README.md) · 维护手册索引
- [地图数据接入](docs/MAP_ARTIFACTS.md) · [离线地图构建](infra/maps/offline/README.md)
- [PHP API](infra/api/README.md) · [Nginx 配置](infra/nginx/README.md) · [SEO 处理](infra/seo/README.md)
- [ASSET_RIGHTS.md](ASSET_RIGHTS.md) · 素材来源及第三方字体、组件和数据的授权声明

### 协议范围

- **源码** · 社团自研的前后端源码、构建脚本和地图脚本按 [MIT 许可证](LICENSE) 开源。
- **社团素材** · 温州商学院 Minecraft 社团标志、校园实景图、社员合影与校园模型数据包保留全部权利（All Rights Reserved）。仅限非商业展示，未经授权不得商用或二次分发。
- **第三方内容与历史归档** · 第三方字体、前端库、气象数据和 [map-artifacts/](map-artifacts/) 中的旧版地图产物各自遵循原有许可，详见 [ASSET_RIGHTS.md](ASSET_RIGHTS.md)。

### 来源标注与使用通知

复用源码或基于源码二次开发时，请按 MIT 许可证的要求，在所有副本或实质性部分中保留版权声明和许可声明。

也请在项目中显著标注来源 **WZBC MC / WZBC-Web**。使用后，欢迎通过 [GitHub Issues](https://github.com/WZBCMC/wzbcmc-site-v5/issues) 或社团邮箱 [wzbcminecraftclub@163.com](mailto:wzbcminecraftclub@163.com) 通知作者。显著标注来源和使用通知均为自愿。

## 联系与声明

加入社团请看[入社指南](https://www.wzbcmc.cn/join.html)。网站问题可在 [GitHub Issues](https://github.com/WZBCMC/wzbcmc-site-v5/issues) 反馈，请勿公开个人资料、邀请码或申请结果链接。

本站由温州商学院 Minecraft 社团维护，未经学校官方背书。本项目并非 Minecraft 官方产品，未获 Mojang 或 Microsoft 批准，也与其无隶属关系。
