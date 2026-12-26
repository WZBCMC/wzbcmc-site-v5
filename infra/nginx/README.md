# 服务器侧 nginx 配置

官网是**纯静态站点 + 一个同站 API**。静态部分由 `infra/demo/package.cjs` 产出，
不在这里；本目录是宝塔面板 vhost 需要 include 的片段，以及接线说明。

| 文件 | 作用 |
|---|---|
| `demo-locations.conf` | 静态路由：403/404 处理、安全头、各类 404 守卫、地图瓦片的 gzip_static 与稀疏瓦片 204、校验式缓存 |
| `api-locations.conf` | 同站 API：`^~ /api/` 交给 PHP 8.1，其余路径不解析 PHP |
| `legacy-redirects.conf` | 旧地址和短地址的 301、已下线功能的 410，全部是精确匹配 |
| `site-server.snippet.conf` | 站点 `server{}` 内的主机规范化 301 与并发/限速设置 |

## 部署布局

```
/www/wwwroot/wzbcmc.cn/                 # 站点根（面板的 root）
├─ index.html …  campus-maps/           # ← release 的 wwwroot 内容（纯静态）
└─ api/                                 # ← infra/api 的 index.php + lib/
    ├─ index.php
    └─ lib/

/www/deploy/<release>/                  # 制品与审计留档
├─ wwwroot/  nginx/  API/  SEO/  tools/
├─ SHA256SUMS  release.json

/www/deploy/wzbcmc-api/                 # APP_ROOT（**站点根目录之外**）
├─ config.php                           # 可选运维开关
├─ cache/                               # 缓存与限流状态（www:www）
└─ logs/                                # claim-YYYY-MM-DD.log（按日假名，0600）
```

> 缓存与日志**必须在站点根目录之外**：站点根下的文件是可直接被公网取到的，
> 而 `*.json` 不在危险后缀拦截列表里。
> API 源码也**不能放进 release 的 `wwwroot`** —— `package.cjs` 的安全扫描（`artifact` 模式）
> 会拒绝 `.php`，这是有意的。

## vhost 接线

在站点自己的 `server{}` 块里（保留面板生成的 listen / server_name / TLS / 日志段）：

```nginx
index index.html;
root /www/wwwroot/wzbcmc.cn;

# 纯静态站点：面板默认那三行要停用
# include enable-php-81.conf;                                   ← 注释掉
# include /www/server/panel/vhost/rewrite/<domain>.conf;        ← 注释掉（旧 PHP 伪静态）
# error_page 404 /404.php;                                      ← 注释掉（改由 demo-locations.conf 接管）

include /www/deploy/wzbcmc-seo/demo-locations.conf;
include /www/deploy/wzbcmc-seo/api-locations.conf;
```

并把 `site-server.snippet.conf` 的内容并入 `server{}`。

## `demo-locations.conf` 与上游的关系（**改动前必读**）

本目录的 `demo-locations.conf` 是**从上游 release 里的 `nginx/demo-locations.conf` 派生的副本**。
上游那份保持原样、**线上不 include**；线上 include 的是我们这份（放在 `/www/deploy/wzbcmc-seo/`）。
**上游推新版本时，直接覆盖这份副本会静默破坏下面六处**，必须逐条人工并进去：

| # | 偏离上游的地方 | 若被覆盖的后果 |
|---|---|---|
| 1 | **移除** `add_header X-Robots-Tag "noindex, nofollow"` | 全站被重新 noindex 关死，SEO 归零 |
| 2 | `.php` 守卫：server 级 `if` → **regex location** | 整个 API 失效（见下方坑 1） |
| 3 | **移除** `/api/` 的 503 占位 | API 返回 503 |
| 4 | CSP `frame-ancestors` **放行 `http://150.158.12.29:10000`** | 宝塔「热力图」预览空白 |
| 5 | **新增** `charset utf-8;` | 分享卡片 / Bing 预览里的中文变乱码（见下方坑 5） |
| 6 | `/invite-result`、`/invite-result.html` **两条精确映射**，`no-store`、`no-referrer`、`noindex, nofollow` | 校外申请的私密链接全部 404 |

保留不动：`X-Frame-Options: SAMEORIGIN`（实现了 `frame-ancestors` 的浏览器会忽略它）。
完整清单与理由见 `docs/OUR-CHANGES.md` 第二节。

## 五个必然踩到的坑

1. **`.php` 拦截必须是 regex location，不能是 server 级 `if`。**
   server 级 `if` 在 rewrite 阶段执行，会把旧版 `try_files` 产生的 `/api/index.php`
   内部跳转一起 404 掉，整个 API 失效。`^~ /api/` 前缀优先级高于正则 location，
   所以改制后 API 放行、站点其余位置仍然拦得住。

2. **必须关掉 `fastcgi_intercept_errors`。**
   `nginx.conf` 全局开了 `fastcgi_intercept_errors on;`，配合站点里的
   `error_page 404 /404.html`，会把 PHP 返回的 404 改写成整站 HTML 404 页，
   响应体丢掉（现象很迷惑：429 能透出、404 变 HTML）。
   在 `location ^~ /api/` 里显式 `fastcgi_intercept_errors off;` 即可。

3. **宝塔面板会重写 vhost 的模板部分。**
   在面板改「PHP 版本」「流量限制」等设置会重写 vhost，`include` 行可能被清掉、
   并发/限速三行会被覆盖。改完面板设置**务必复查**这两处，并 `nginx -t`。

4. **地图站不能沿用宝塔默认限流。**
   默认 `limit_conn perip 15` + `limit_rate 1024k` 会让 BlueMap 高并发瓦片大量 503
   （实测 40 并发 → 15 个 200 + 25 个 503，错误日志 `limiting connections by zone "perip"`）。
   `site-server.snippet.conf` 里给的 `perip 300 / perserver 2000 / limit_rate 0` 是实测可用值。

5. **静态响应要不要 `charset`？要。**
   不给 `charset utf-8;` 时静态响应的头只有 `Content-Type: text/html`，**没有 charset**。
   浏览器会自己读 `<meta charset>`，但按 HTTP 规范 `text/*` 无 charset 时接收方**可以按
   ISO-8859-1 处理** —— Bing 的 URL 检查、以及部分社交平台的 OG 抓取器就是这么干的，
   于是 UTF-8 的 `og:title` 被显示成 `æ¸©å·å¦é¢`（`温州商学院`）。
   页面本身没坏，坏的是抓取方对编码的假定。加一行即可：
   ```nginx
   charset utf-8;
   ```
   （`charset_types` 默认只覆盖文本类，`application/json` 之类不受影响；源编码与目标一致时
   nginx 不会做转换，只补响应头。）

## 验收命令

```bash
# 静态回归
curl -sS -o /dev/null -w '%{http_code}\n' https://www.wzbcmc.cn/
curl -sS -o /dev/null -w '%{http_code} %{content_type}\n' https://www.wzbcmc.cn/no-such-page   # 404 text/html

# API 回归
curl -sS -o /dev/null -w '%{http_code} %{content_type}\n' https://www.wzbcmc.cn/api/v1/servers      # 200 application/json
curl -sS -o /dev/null -w '%{http_code} %{content_type}\n' https://www.wzbcmc.cn/api/v1/nope         # 404 application/json
curl -sS -o /dev/null -w '%{http_code}\n' https://www.wzbcmc.cn/api/lib/Db.php                        # 404
curl -sS -o /dev/null -w '%{http_code}\n' https://www.wzbcmc.cn/index.php                              # 404

# 申请结果页：前两个 200 且带 no-store / no-referrer / noindex，第三个 404
curl -sS -o /dev/null -D - https://www.wzbcmc.cn/invite-result | grep -iE '^HTTP|cache-control|referrer-policy|x-robots-tag'
curl -sS -o /dev/null -D - https://www.wzbcmc.cn/invite-result.html | grep -iE '^HTTP|cache-control|referrer-policy|x-robots-tag'
curl -sS -o /dev/null -w '%{http_code}\n' https://www.wzbcmc.cn/invite-result/x

# 地图回归
curl -sS -o /dev/null -D - https://www.wzbcmc.cn/campus-maps/3d/maps/campus/tiles/0/x-2/z-8.prbm | grep -i content-encoding  # gzip
curl -sS -o /dev/null -w '%{http_code}\n' https://www.wzbcmc.cn/campus-maps/3d/maps/campus/tiles/0/99999/99999.prbm            # 204
```

## 回滚

改动前会备份到 `/www/backup/`（`nginx-wzbcmc.cn.conf.*`、`wzbcmc-seo-*.conf.*`）。
恢复备份 → `nginx -t` → `nginx -s reload`。
上一版静态制品保留在 `/www/deploy/<旧 release>/`，站点根内容可直接从它重新同步。

## 申请结果页的响应头

`/invite-result` 的 location 里只能 `set` 变量，不能写 `add_header`：nginx 的子级只要出现一条
`add_header`，上级的安全头就全部不再继承。要改这一页的头，改 `$campus_cache`、`$page_referrer`、
`$campus_robots` 三个 server 级变量。

## 单一 nosniff 与预览范围请求

api-locations.conf 使用 fastcgi_hide_header 过滤 PHP 返回的 X-Content-Type-Options。
仅在同一 server 已加载 demo-locations.conf 的 nosniff always 时启用。API 子块不要单独
add_header 覆盖父级安全头。PHP 直连仍输出 nosniff。保留固定 /api/index.php、4k 限制、
错误透传及站点路径守卫。隔离验证 200、404、429、503 的头部数量及 JSON 错误体。

v5 使用静态图片，无需生产视频例外。静态预览默认仅绑定回环，GET 单段字节范围支持
206 和 416，多段或无法验证的 If-Range 回完整资源，HEAD 仅返回元数据。使用真实路径
校验普通文件、压缩备选和错误页，禁止目录外链接。预览根须为可信且只读的静态制品。
本地 /api/ GET 返回演示 503，不代理生产。后续若启用视频，再核对生产 MIME、Range 和缓存。
