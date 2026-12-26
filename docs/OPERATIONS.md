# 构建、部署、运维与排障

## 一、环境要求

| 项 | 版本 | 说明 |
| --- | --- | --- |
| Node | **24.x**（`build.cjs` 会断言，非 24 直接报错） | 开发机构建用 |
| PHP | **8.1 或 8.2**（服务器已装；作者设想的 8.5 不可用） | 仅 API 用 |
| 磁盘 | 打包地图需要约 800MB 空闲 | 开发机 C 盘曾只剩 1.7GB，建议把产物放 D/E 盘 |

---

## 二、构建链（改页面时走这条）

```bash
# 1) 构建 11 个官网页面（integrated 模式 + 四个 API 开关；校外申请没上线时去掉后两个）
PUBLIC_DEPLOYMENT_MODE=integrated \
PUBLIC_STATUS_API_ENABLED=true \
PUBLIC_INVITE_API_ENABLED=true \
PUBLIC_INVITE_RECEIPT_ENABLED=true \
PUBLIC_INVITE_APPLICATION_ENABLED=true \
  node -e "require('./infra/demo/build.cjs')(true)"
#   ↑ 传 true = PUBLIC_DEMO_MAPS=true（页面显示地图入口），但不会拷贝 255MB 地图

# 2) SEO 后处理（必须做，否则 title/canonical/OG/JSON-LD/sitemap 全是旧的）
node infra/seo/optimize.cjs apps/web/dist

# 3) （可选）通知 Bing 等引擎来抓
node infra/seo/indexnow.cjs
```

产物在 `apps/web/dist/`。

> **两条容易漏的**：
> 1. `build.cjs` 直接 `node infra/demo/build.cjs` 会走 `build(false)`，**地图入口是关闭的**。必须用上面那种 `require(...)(true)` 的写法。
> 2. 第 2 步绝对不能跳。`optimize.cjs` 是**另加的一层**，它负责所有 meta 与 sitemap。

### 出完整 release（含地图，约 293MB）

```bash
npm run package:demo -- --maps map-artifacts --output /path/outside/repo
```

`--output` **必须在仓库之外**（脚本会拒绝输出到仓库内）。产出的 `wwwroot/` 已含 `campus-maps/`。

---

## 三、打包（只改页面时，约 160KB）

```bash
tar -czf site-content-NN.tar.gz -C apps/web/dist \
  index.html campus.html servers.html launcher.html join.html skin.html maps.html invite.html invite-result.html school.html 404.html \
  robots.txt sitemap.xml _astro assets/og-cover.jpg \
  assets/logo-mark.png assets/logo-mark-512.png assets/favicon-32.png assets/icon-180.png \
  assets/launcher assets/fonts/noto \
  <IndexNow key>.txt
```

**为什么只挑这些**：这样部署完全不会碰到 `campus-maps/`（255MB）与 `api/`，一次改页面只需 160KB。
`assets/launcher`（启动器页的图标和截图，约 0.5MB）只有第一次上线和换图时才需要；`assets/fonts/noto` 只要重裁过字体就要一起带上，否则新字会掉回系统字体。

---

## 四、部署

### 通用规则（三种场景都一样）

1. **上传**：用宝塔 MCP 的 Upload，**两端核对 sha256**（见坑 9）
2. **解压到站点根** `/www/wwwroot/wzbcmc.cn/`
3. **改属主**：`chown -R www:www <解压出来的路径>`
4. **跑验收清单**（见第七节）

### 场景 A：只改静态页面（最常见）

```bash
tar -xzf site-content-NN.tar.gz -C /www/wwwroot/wzbcmc.cn
chown -R www:www /www/wwwroot/wzbcmc.cn/_astro /www/wwwroot/wzbcmc.cn/assets
for f in index.html campus.html servers.html launcher.html join.html skin.html maps.html invite.html invite-result.html school.html 404.html robots.txt sitemap.xml; do
  chown www:www /www/wwwroot/wzbcmc.cn/$f
done
```

**同时要更新 release 副本**（站点根与 `/www/deploy/wzbcmc-site-*/wwwroot/` 是副本关系，不是软链）。

### 场景 B：改 API

先执行下文「异步采集与切换」，只传 `infra/api/index.php` 和 `infra/api/lib/` 到站点根 `api/`；`APP_ROOT`（`/www/deploy/wzbcmc-api/`）里的 `cache/`、`logs/` 不要动。

### 场景 C：改地图

**整目录替换**，不要叠加复制（否则已删除的瓦片会残留）：

```bash
mv /www/wwwroot/wzbcmc.cn/campus-maps /www/backup/campus-maps.__old_$(date +%Y%m%d)
mv <新目录>/campus-maps /www/wwwroot/wzbcmc.cn/campus-maps
chown -R www:www /www/wwwroot/wzbcmc.cn/campus-maps
```

### 改服务器配置（nginx）

**改仓库 → 上传 → 覆盖派生副本 → `nginx -t` → reload**：

```bash
cp 新配置 /www/deploy/wzbcmc-seo/<文件名>.conf     # ← 线上 include 的是这里
nginx -t && nginx -s reload
```

改 vhost 之前**必须**先 `cp -a` 备份到 `/www/backup/`。

---

## 五、回滚

| 要回滚什么 | 用什么 |
| --- | --- |
| 静态页面 | `/www/backup/site-content-0N-before.tar.gz`（每次部署前自动打的） |
| 整站（含 API/SEO） | `/www/deploy/wzbcmc-site-<旧日期>/` 整目录换回 |
| 地图 | `/www/backup/campus-maps.__old_*` |
| nginx 配置 | `/www/backup/nginx-wzbcmc.cn.conf.<原因>-<时间>` 与 `/www/backup/demo-locations.conf.*` |
| **换回旧版官网（第一代）** | `/www/wwwroot/wzbcmc.cn.__old_20260920/` + `/www/backup/wzbcmc.cn-root-20260920-150934.tar.gz` |

换回旧版本的完整三步：**换回站点根目录 → 恢复 nginx 配置 → reload**。

---

## 六、日常检查（一分钟版）

```bash
for p in / /campus.html /servers.html /launcher.html /join.html /skin.html /maps.html /invite.html /invite-result /school.html \
         /campus-maps/3d/ /api/v1/servers /api/v1/skin-stats /sitemap.xml /robots.txt; do
  printf "%-22s %s\n" "$p" "$(curl -sSk -o /dev/null -w '%{http_code}' https://www.wzbcmc.cn$p)"
done
curl -sSk -o /dev/null -w 'unknown %{http_code}\n' https://www.wzbcmc.cn/nope        # 期望 404
curl -sSk -o /dev/null -w 'legacy301 %{http_code}\n' https://www.wzbcmc.cn/about     # 期望 301
curl -sSk -o /dev/null -w 'legacy410 %{http_code}\n' https://www.wzbcmc.cn/music/    # 期望 410
df -h / | tail -1
```

另外每月看一次：**证书剩余天数**（三站共用泛域名证书，宝塔面板可查）。

---

## 七、验收清单（每次部署后跑）

- [ ] 11 个官网页面全部 200
- [ ] `/invite-result` 与 `/invite-result.html` 都是 200，带 `Cache-Control: no-store`、`Referrer-Policy: no-referrer`、`X-Robots-Tag: noindex, nofollow`；`/invite-result/`、`/invite-result/x` 是 404
- [ ] 未知路径 404，且返回的是**自定义 404 页**（不是 nginx 默认页）
- [ ] 旧路径 301 与 410 仍然正确
- [ ] `/api/v1/servers` 返回真实数据（不是 503、不是空）
- [ ] `/sitemap.xml` 条数正确（当前 9 条，不含 `/invite-result`）
- [ ] 首页 `frame-ancestors` 里仍有宝塔面板白名单
- [ ] 地图：`/campus-maps/3d/` 200、抽一个 `.prbm` 瓦片 200 且带 `content-encoding: gzip`
- [ ] 页脚备案号仍在
- [ ] 浏览器无痕打开看一眼

---

## 八、故障排查手册（本项目的坑，全在这里）

> 每条都是**真实踩过的**。格式：现象 → 根因 → 处理 → 预防。

### 坑 1：3D 地图打开后大量瓦片 503

- **现象**：部分 `.prbm` / `.png` 返回 503，错误日志出现 `limiting connections by zone "perip"`
- **根因**：宝塔默认 `limit_conn perip 15`。3D 瓦片并发远超 15；再叠加 `limit_rate 1024k`（每块 392KB 的瓦片要占住连接约 0.4 秒）→ 连接池瞬间打满
- **处理**：`limit_conn perserver 2000; limit_conn perip 300; limit_rate 0;`
- **判定方法**：并发 curl 同一个瓦片，若部分 503 且错误日志有 `limiting connections by zone "perip"` 即命中
- **预防**：**不要**在宝塔 UI 改这个站点的「流量限制」——面板会用自己存的值覆盖这三行

### 坑 2：所有 `/api/` 请求 404，但 `.php` 文件明明存在

- **现象**：API 整体失效；日志看不出明显错误
- **根因**：`.php` 守卫如果写成 **server 级 `if`**，它在 **rewrite 阶段**执行，会把 `try_files` 产生的 `/api/index.php` **内部跳转**也一起 404
- **处理**：改成 **regex location**（`location ~* \.(php|...)$ { return 404; }`）。前缀 `location ^~ /api/` 优先级高于正则 location，API 因此放行

### 坑 3：PHP 返回的 404 变成了整站 HTML 页（但 429 正常）

- **现象**：API 该返回 JSON 404 时却返回了整页 HTML；而 429 能正常透出，现象很迷惑
- **根因**：`nginx.conf` **全局** `fastcgi_intercept_errors on` + 站点 `error_page 404 /404.html` → PHP 的 404 被改写成整站 404 页
- **处理**：在 `location ^~ /api/` 内显式 `fastcgi_intercept_errors off;`

### 坑 4：首页 301 死循环（改旧路径收敛时踩到）

- **现象**：`/` 返回 301，且指向自己；整站首页打不开
- **根因**：站点有 `index index.html;`。请求 `/` 时 nginx **先内部改写成 `/index.html` 再重新做 location 匹配**；若此时存在 `location = /index.html { return 301 /; }`，`/` 就会 301 到自己
- **处理**：**不要**给 `/index.html` 写 301。重复问题交给页面上的 canonical（已指向 `/`），站内链接也早已归一
- **注意**：reload 之后立刻测试可能仍命中旧 worker，**等 1-2 秒再断言**

### 坑 5：410 变成了 200（比坑 4 更阴险）

- **现象**：本该 410 的死链返回 **200**，页面还是我们自己的错误页，不测状态码根本发现不了
- **根因**：`error_page 410 = /404.html;` 里的 **`=`** 会让 nginx 采用**内部请求的状态码**（`/404.html` 返回 200）→ 410 被吞掉
- **处理**：去掉 `=`，写成 `error_page 410 /404.html;`
- **同理**：`error_page 404` 也是这个规则

### 坑 6：改了 nginx 配置，过一阵又变回去了

- **根因**：宝塔面板会重写 vhost（改站点设置、改 PHP 版本、改流量限制时）
- **处理**：改动后**务必复查**；发现被覆盖就从 `/www/backup/` 恢复
- **预防**：改完立刻备份；把"面板 UI 会覆盖"写进变更记录

### 坑 7：Let's Encrypt 续期失败

- **根因**：证书验证目录 `/.well-known` 被**点文件守卫**（`if ($uri ~ "(^|/)\.") { return 404; }`）拦掉
- **处理**：`/.well-known` 需要单独放行。当前 vhost 里已有 `location ~ \.well-known { allow all; }`，**不要删**

### 坑 8：用 `gzip_static` 直出时响应没有 `Vary: Accept-Encoding`

- **原因**：`gzip_vary` 只对 **gzip filter** 生效，对 `gzip_static` 直出的 `.gz` 不生效
- **影响**：本站无 CDN、且 `.gz` 文件没有未压缩孪生，所以**没有正确性问题**，不用管

### 坑 9：用 MCP 传配置文件时**静默丢了一个字节**

- **现象**：`nginx -t` 通过，但配置语义已坏（`try_files $uri $uri/ =404` 变成 `$uri =404`）
- **根因**：曾用 base64 传输，途中丢字节；**语法检查抓不到语义损坏**
- **处理**：**必须两端算 sha256 比对**。不一致就逐指令行核对（去注释后 diff）
- **附**：MCP Bash 的 stdout 是乱码（非 UTF-8），**不要靠它回显中文来确认写入正确**，只认哈希

### 坑 10：PowerShell 的中文输出/重定向不可信

- **现象**：改完文件用 PowerShell 复核，显示乱码；`gh issue view` 拿到的正文替换不上（编码不匹配）
- **处理**：写文件用 Write 工具（显式 UTF-8）；**复核用 Read 工具读文件**，不要信控制台回显
- **同理**：给服务器的校验清单若由 PowerShell 写出会带 CRLF，`sha256sum -c` 会报 `file\r: No such file`。需先 `sed -i 's/\r$//'` 归一化

### 坑 11：`robots.txt` / `sitemap.xml` 曾长时间 404

- **根因**：换站时这两个文件还没生成/部署
- **处理**：它们由 `optimize.cjs` 生成，**只要跑了 SEO 后处理就有**。没有就是漏了第 2 步

### 坑 12：开发机磁盘被构建产物吃满

- **现象**：C 盘只剩 1.7GB，而一次完整 release + 中间物能到 1.4GB
- **处理**：把产物放到 D/E 盘；用完删除中间目录（`maps/`、`release-*/`、`*-stage/`、`*.tar.gz`）
- **注意**：`map-artifacts/`（249MB）是**仓库内容**，不要删

---

## 九、跟本项目无关但会被误判成故障的事

| 现象 | 其实是什么 |
| --- | --- |
| 503 响应体里带 `/bt-stats.js`、`/bt-replay.js` | 宝塔「网站监控/会话回放」注入的，正常 |
| 大量 404 请求 `.env`、`.git/HEAD`、`*.rar`、`$(pwd)/...` | 互联网背景扫描，全部 404/403 是正确的 |
| `/.env` 返回 403 而不是 404 | 点文件守卫比模板更严，是好事 |
| 服务器 curl 不支持 `%header{}` | 服务器上 curl 版本旧，用 `-I` 代替 |


## 异步采集与切换

以下为新版本发布步骤，尚未执行。先备份原 API、独立配置及实际 include 的 Nginx 副本。
在站外 release 中保留 infra/tools 和 infra/api/lib 的相对布局。按 [API 手册](../infra/api/README.md)
预建私有目录，使用与 API 同一用户的 crontab，按实际版本调整 CLI 和 release 路径。

~~~cron
WZBC_API_ROOT=/www/deploy/wzbcmc-api
* * * * * timeout 20s /www/server/php/81/bin/php /www/deploy/wzbcmc-current/infra/tools/collect-status.php
* * * * * sleep 30 && timeout 20s /www/server/php/81/bin/php /www/deploy/wzbcmc-current/infra/tools/collect-status.php
~~~

退出码 0 表示至少一服成功，1 为存储错误，2 为全失联，3 为锁忙，124 为外部超时。
监测每服 observed_at 和 cron 状态，至少观察两个周期再切 Web。空快照不会触发同步补采。

切换前必须在官网 FPM 池显式配置 `WZBC_DB_ENV`，指向站外 SkinNexus MySQL 专用只读配置文件的绝对路径，字段见[后端说明](../infra/api/README.md#独立只读连接)。表无前缀，省略 DB_PREFIX。未设置、不可读或缺键时查库请求返回 503，不回退到旧站配置。验收时检查统计冷请求，避免命中缓存掩盖配置错误。

官网只读账户的 SELECT 列为 `invitation_codes(description,used_by,code)`（按 `ORDER BY id` 取首条，按列授权还须包含 `invitation_codes.id`）、`users(id,permission,last_sign_at,updated_at)`、`players(id,uid,name,created_at,updated_at)` 和 `textures(type)`。无需授权 `invite_applications`、`ygg_tokens` 或 `web_sessions`。

SkinNexus 原生 `invitation_codes` 表没有 `code` 单列唯一索引。可直接通过 SkinNexus 管理后台添码。使用 `import-invite-codes.php` 批量导入前，必须确认已有完整的 `UNIQUE(code)` 并通过预检。

仅替换本站 api-locations.conf 派生副本，核对 fastcgi.conf 将 SCRIPT_FILENAME 指向改写后的
/api/index.php 并保留原 REQUEST_URI，nginx -t 通过后 reload。验证六个端点、JSON 404、
429/Retry-After、私有文件不可访问及地图路由。切换时新旧限流文件不共享额度。
上线前同步邀请页告知，安排每日按批准期限清理 claim 日志。回滚先关闭领取，停新任务，
恢复匹配的 API、配置与 Nginx 副本并复验。旧版依赖 Skin 配置且记录明文，切勿直接恢复领取。
不删除限流状态、批次账本或回灌 Skin。

### 天气采集与图标发布

先更新站外 infra/api/lib、infra/tools 两个采集脚本与站内 API，保留原路径及权限。
既有 30 秒 MC 任务自动采集图标，旧快照的 icon 为 null。CLI 和 Web 使用同一 WZBC_API_ROOT。
确认 CLI 加载 curl、配置可信 CA（必要时指定 curl.cainfo），保持 TLS 校验。沿用上面 crontab 的环境变量。

~~~cron
*/10 * * * * timeout 8s /www/server/php/81/bin/php /www/deploy/wzbcmc-current/infra/tools/collect-weather.php
~~~

天气任务退出 0 成功，3 锁忙，1 表示网络、校验或存储失败。天气采集只允许向 api.open-meteo.com:443
出站，固定坐标 27.9219,120.7037。非阻塞锁防重入。GET /api/v1/weather 走现有
^~ /api/ 固定入口，无需新增 PHP location。沿用站点连接限制和 60 秒公共缓存，
不计入领码额度，访客请求不能增加气象源调用次数。监控 source、observed_at 和 stale，
单看 HTTP 200 无法判断采集是否健康。检查冷启动、旧数据、损坏缓存与 405，确认前端署名。
回滚时先停天气任务，回退两个采集器和 API、契约，旧版可能要等待一次 MC 采集后才恢复小快照。

### CI 依赖

Node 24 下运行 npm ci --prefix apps/web 和 npm audit --prefix apps/web --audit-level=moderate。
SVGO 4.1 的两个选择器依赖通过局部 overrides 跨主版本更新，保留 svgo-compat 测试。
上游声明兼容版本后再移除覆盖并复跑 audit、前端检查、单测、地图、双模式构建和 SEO。

## 校外申请上线与停用

前端两个构建开关和后端 `config.php` 的两个开关一一对应，默认都是关：

| 做什么 | 前端构建 | 后端 |
| --- | --- | --- |
| 打开私密链接看结果 | `PUBLIC_INVITE_RECEIPT_ENABLED=true` | `invite_receipt_enabled` |
| 提交申请 | `PUBLIC_INVITE_APPLICATION_ENABLED=true` | `invite_application_enabled` |

只开申请、不开查询会让构建直接报错。校内名单领取用的是 `PUBLIC_INVITE_API_ENABLED`，和这两个互不影响。

上线：

1. 按 [后端说明](../infra/api/README.md) 准备好 Skin、密钥和 `invite_origins`，先开 `invite_receipt_enabled`。
2. 同步 nginx 派生副本并 `nginx -t`，部署带 `invite-result.html` 的新构建，核对验收清单里 `/invite-result` 那一条。
3. 到 Cloudflare 后台的 Web Analytics 排除 `/invite.html`、`/invite-result`、`/invite-result.html`。
4. 开 `invite_application_enabled`，再部署两个开关都打开的构建。用一份测试申请走完提交、审核、查看、注册。

停用：先关 `invite_application_enabled`（表单会提示暂未开放），再部署只开查询的构建，表单变成「暂停接收」。查询至少再留 9 天，等已经发出去的私密链接全部过期。

私密链接里 `#` 后面的凭证不会发给服务器，访问日志里也不该出现；日志里查到 64 位凭证就是出了问题。

## 后端优化发布检查表

1. 先在隔离目录运行 [离线测试](../infra/api/README.md)，保留旧 API、采集器、CLI 和实际 Nginx include 副本。单机私有目录需可创建 0600 文件、同目录 rename、稳定 flock 和持久文件 fsync。不要通过清空 cache 或导入目录解决故障。
2. 先影子采集再切换。MC 每条线路自 DNS 开始共享 2.5 秒，先校验全部 A，再最多试 3 个唯一公网 IPv4。系统 DNS 本身可能阻塞，超时返回后不会建连。保留 cron 外层 timeout 20s。全失联不覆盖快照，监测每服 observed_at 而非只看进程退出码。
3. 天气两次尝试合计最多 5 秒，仅临时 DNS、连接、502/503/504 在预算足够时补试一次。429 或带 Retry-After 的 503 保存在独立退避缓存，等待 60 秒至 24 小时。证书失败先核对 CLI 的可信 CA，不关闭 TLS 校验。检查 collector=weather 的 tls、timeout、gateway、backoff、weather_daily、older_observation 和 storage_or_internal 分类，旧值超过两小时切换时钟。锁忙退出 3 不重复启动任务。
4. 按 [Nginx 手册](../infra/nginx/README.md) 核对父级安全头，再同步 API 片段。验证 200、404、429、503 每个响应仅一条 nosniff。检查统计临期与天气边界的 max-age。仅 429 和领取全站限流 503 带 Retry-After。监控 wzbc_api_failure 的 tag 和事件号，禁止打印异常详情或请求参数。
5. CLI 须一起发布 InvitePreflight.php 与 import-invite-codes.php，确认目标独占的 WZBC_IMPORT_STATE。先执行 --preflight，再运行脱敏预演。遇到 code_unique_index、strict_mode 或 column_spec 时停写并另行审核数据库变更，禁止工具自动建索引。commit_unknown、committed_marker_pending、committed_unlock_failed 都应先做只读对账，不能直接重试或删除标记。
6. 回退先暂停新增采集与导入，恢复匹配的站外工具、站内 API、安全头和配置副本，再按授权复验。未决批次保持封存。云端 CI、生产数据库、真实 DNS 和网关验收须与本地测试区分。
