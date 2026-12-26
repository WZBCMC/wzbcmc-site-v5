# 服务器与基础设施

## 一、服务器

| 项 | 值 |
| --- | --- |
| 公网 IP | **150.158.12.29** |
| 主机商 / 地域 | 腾讯云，**中国上海**（因此必须有 ICP 备案） |
| 系统 | Ubuntu，glibc 2.35 |
| 规格 | 2 核 / 3.4 GB 内存 / 63 GB 磁盘（已用约 61%） |
| 面板 | 宝塔面板，默认端口 **10000（明文 HTTP，无 TLS）** |
| 我们的接入方式 | opencode 的 remote MCP：`https://150.158.12.29:8765/bt-mcp-<token段>/mcp` |

> MCP 用宝塔的**私有 CA**签发证书，因此需要把整条链（3 张：叶子 `CN=150.158.12.29` + 中间 `CN=宝塔面板` + 根 `CN=宝塔`）存成本地 crt，并通过用户级环境变量 `NODE_EXTRA_CA_CERTS` 让 Node/Bun 信任它。**只提取第一张会失败。**

## 二、域名与 DNS

| 项 | 值 |
| --- | --- |
| 主域名 | `wzbcmc.cn`、`www.wzbcmc.cn`（均解析到 150.158.12.29） |
| canonical | **统一 `https://www.wzbcmc.cn`**；apex 与 http 全部 301 到它 |
| DNS 托管 | **Cloudflare**（`thea.ns.cloudflare.com` / `christian.ns.cloudflare.com`） |
| ICP 备案号 | **浙ICP备2024074800号-1**（页脚必须显示，链到 `beian.miit.gov.cn`） |

**新增子域不需要另签证书**：现在是泛域名证书（见下）。

## 三、证书

| 项 | 值 |
| --- | --- |
| 类型 | Let's Encrypt，**泛域名**：`*.wzbcmc.cn` + `wzbcmc.cn` |
| 覆盖 | 三个站点共用同一张 |
| 续期 | 由宝塔自动续期；**注意 `/.well-known` 必须放行**（见 `OPERATIONS.md` 坑 7） |

## 四、面板上的三个站点

| 站点 | 根目录 | 技术 | 说明 |
| --- | --- | --- | --- |
| **wzbcmc.cn** | `/www/wwwroot/wzbcmc.cn` | **纯静态 + `/api/` 一处 PHP 8.1** | 本项目的站点 |
| skin.wzbcmc.cn | `/www/wwwroot/skin.wzbcmc.cn` | Blessing Skin **6.0.2**（Laravel + PHP 8.1） | 皮肤站，独立应用 |
| janus | — | Node | 与本项目无关 |

> **官网与皮肤站是两个独立的站**，但**共用一个 MySQL 库**。

## 五、nginx 布局

### vhost：`/www/server/panel/vhost/nginx/wzbcmc.cn.conf`

本站点的 vhost 里与本项目相关的部分：

```nginx
server_name wzbcmc.cn www.wzbcmc.cn;
index index.html;
root /www/wwwroot/wzbcmc.cn;

# 主机规范化（与页面 canonical 一致）
if ($host = wzbcmc.cn) { return 301 https://www.wzbcmc.cn$request_uri; }
if ($scheme = http)    { return 301 https://www.wzbcmc.cn$request_uri; }

# 限速三行（**不要在面板 UI 里改流量限制**，会被覆盖）
limit_conn perserver 2000;
limit_conn perip 300;
limit_rate 0;

# PHP 只在 /api/ 开
#include enable-php-81.conf;          ← 全局关闭

# 三段 include（顺序：legacy → demo-locations → api-locations）
include /www/deploy/wzbcmc-seo/legacy-redirects.conf;
include /www/deploy/wzbcmc-seo/demo-locations.conf;
include /www/deploy/wzbcmc-seo/api-locations.conf;
```

### 三段 include 的职责

| 文件 | 管什么 |
| --- | --- |
| `legacy-redirects.conf` | 旧路径 301/410；`error_page 410 /404.html` |
| `demo-locations.conf` | 静态路由、安全响应头、地图 location、404、`.php` 守卫（regex location） |
| `api-locations.conf` | `location ^~ /api/` → PHP，含 `fastcgi_intercept_errors off` |

> **重要**：线上 include 的是 `/www/deploy/wzbcmc-seo/` 下的**派生副本**，不是仓库 `infra/nginx/` 里的文件，也不是 release 里的作者原件。改仓库不会自动生效，必须手动同步。

## 六、站点根目录结构

```
/www/wwwroot/wzbcmc.cn/
├── index.html campus.html … school.html 404.html     11 个页面
├── _astro/                                            带 hash 的 CSS/JS
├── assets/                                            图片、图标、og-cover.jpg
├── api/                                               同站 PHP API（index.php + lib/）
├── campus-maps/                                       255MB / 7777 文件（3D + 2D 地图）
├── robots.txt / sitemap.xml                           optimize.cjs 生成
├── <IndexNow key>.txt                                 收录加速归属证明
└── cache/            ← ★ 已被移到站点根之外
```

### 站点根**之外**的东西（web 不可达）

| 路径 | 内容 |
| --- | --- |
| `/www/deploy/wzbcmc-api/` | `APP_ROOT`：`cache/`、`logs/claim-YYYY-MM-DD.log`（新版 0600，按日假名） |
| `/www/deploy/wzbcmc-seo/` | 三段 nginx 派生副本 |
| `/www/deploy/wzbcmc-site-<日期>/` | release 审计底本（wwwroot + nginx + API + SEO + tools + SHA256SUMS） |
| `/www/backup/` | 所有备份（站根 tar、nginx 配置、地图旧目录） |
| `/www/wwwroot/wzbcmc.cn.__old_20260920/` | 第一代 PHP 站留档 |

## 七、数据库

| 项 | 值 |
| --- | --- |
| 实例 | 宝塔本机 MySQL |
| 库 | **`wzbcmc`**（官网与皮肤站**共用**，27 张表） |
| 官网用到的表 | `invitation_codes`（邀请码）、`users` `players` `textures`（含披风，统计只读） |
| 官网的权限 | **只读**。API 连接后执行 `SET SESSION TRANSACTION READ ONLY` 作兜底（实测 INSERT 被 `SQLSTATE[25006]` 拒绝） |

**数据规模参考**：`users` 64、`players` 64、`textures` 64、`invitation_codes` 393（其中 342 未使用）。

## 八、凭据策略

新版优先读取官网独立 WZBC_DB_ENV 文件，仅未设置时兼容旧版皮肤站配置路径。
显式配置损坏返回 503。独立用户及授权边界见 [API 手册](../infra/api/README.md)。
保留会话只读，不在仓库保存凭据。实际切换状态须在发布时核实。

## 九、备份现状

| 用途 | 位置 |
| --- | --- |
| 站点根快照（换站前） | `/www/backup/wzbcmc.cn-root-20260920-150934.tar.gz` |
| nginx 配置各阶段 | `/www/backup/nginx-wzbcmc.cn.conf.*`、`demo-locations.conf.*` |
| 每次静态部署前 | `/www/backup/site-content-0N-before.tar.gz` |
| 地图替换前 | `/www/backup/campus-maps.__old_20260920/` |
| 地图制品审计 | `/www/deploy/wzbcmc-site-*/map-artifacts-047/{DEPLOY-RECORD.md,SHA256SUMS}` |

**没有定时备份**。库的备份靠宝塔计划任务（未确认已配置）——**这是本项目的运维缺口，接手后建议补上**。

## 十、服务器物理位置带来的合规约束

服务器在**中国上海**，因此：

1. **必须有 ICP 备案**，且**首页要显示备案号**并链接工信部（已实现，在页脚）
2. 学校系统类查询（教务系统等）属于正常的导航性内容，但页面**必须声明不提供也不代表学校系统**（`school.html` 已实现）
