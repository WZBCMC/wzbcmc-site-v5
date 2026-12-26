# WZBC Demo 01 —— SEO 与上线适配层

> **服务器侧配置已迁到 `infra/nginx/`**（静态路由、API location、主机规范化与限速）。
> 本目录现在只负责「页面元数据」这一层：`optimize.cjs` 改写 HTML。

本目录是**叠加在 demo-01 制品之上的一层**，不改动 `apps/web/src` 任何源文件。
离线产物由 `infra/demo/package.cjs` 生成；本层在其之后运行一次，处理页面元数据与
站点层面的收录、规范化、并发限制。

## 为什么需要这一层

demo-01 的原始制品面向内测域名 `demo.wzbcmc.cn`，出于**防误收录**考虑，在三个地方写了 `noindex`：

| # | 位置 | 内容 |
|---|---|---|
| 1 | `apps/web/src/layouts/Layout.astro` | `<meta name="robots" content="noindex,nofollow">` |
| 2 | `infra/demo/nginx-locations.conf` | 响应头 `X-Robots-Tag: noindex, nofollow` |
| 3 | `apps/web/public/robots.txt` | `Disallow: /` |

三处任意一处生效，搜索引擎就不会收录。挂到正式主域后必须全部解除。

## 目录内容

```
infra/seo/
├─ optimize.cjs                       # 页面后处理器（本层的核心）
├─ README.md                          # 本文件
└─ nginx/
   ├─ demo-locations.seo.conf         # demo-locations.conf 的 SEO 变体
   └─ site-server.snippet.conf        # 站点 server{} 内需并入的附加指令
```

### optimize.cjs

遍历 release 的 `wwwroot/`，就地改写 HTML 并追加文件：

1. **解除收录限制** —— 去掉 `robots` 的 `noindex`，改为
   `index,follow,max-image-preview:large,max-snippet:-1,max-video-preview:-1`；
   `404.html` 保留 `noindex,follow`（规范做法）；申请结果页 `invite-result.html` 是 `noindex, nofollow`。
2. **canonical** —— 10 个可索引页面自引用，主机统一 `https://www.wzbcmc.cn`；首页为根 `/`。
3. **Open Graph + Twitter Card** —— 每页 11 项，含 `og:image`（1200×630）。
4. **JSON-LD** —— 每页 `@graph`：`Organization` / `WebSite` / `WebPage`，
   内页另加 `BreadcrumbList`（和页面上的面包屑逐页比对，不一致就报错）；启动器页有两个
   `SoftwareApplication`，常见问题页是 `FAQPage`，校园页和地图页有 `Place` 与 `WebApplication`。
   版本号、楼名从 `apps/web/src/lib` 取，问答从做好的网页取，这里不另抄。JSON-LD 内的 `<` 转义为 `\u003c`，避免破坏 `</script>`。
5. **标题与描述** —— 10 个标题统一 ≥15 字并含关键词；描述补全到一两句话。
6. **首页 `h1`** —— 原文本为 `WZBCMINECRAFTCLUB.`（词间无空格、无关键词）。
   视觉不变，把 `aria-label` 里的那句话补成视觉隐藏的正文。
7. **站内链接归一** —— `href="/index.html"` → `href="/"`，消除根路径重复入口。
8. **robots.txt / sitemap.xml** —— 重写 robots（`Allow` + `Disallow: /invite-result` + Sitemap 指令），
   生成含 10 条 URL 的 sitemap，不含申请结果页。
9. **og 封面图** —— 由 `assets/campus-wide.webp` 经 `sharp` 生成
   `assets/og-cover.jpg`。**用 JPEG 而非 WebP，是为兼容微信 / QQ 的抓取**。

脚本对每处替换都做了**命中次数断言**（`replaceOnce`），模式不匹配即抛错，
避免"静默什么都没改"。

### nginx/demo-locations.seo.conf

由 `infra/demo/nginx-locations.conf` **派生**，只删掉 `X-Robots-Tag` 那一行
（外加一段说明注释），其余逐行一致。

> 为什么不是原地改原文件：原文件是作者制品的一部分，且被 `SHA256SUMS` 覆盖。
> 为什么不是"再加一个 header 覆盖"：nginx 未编译 `headers-more`（无 `more_clear_headers`），
> 而同名 `add_header` 会**叠加**，爬虫只要看到其中一个 `noindex` 就判定不收录。

### nginx/site-server.snippet.conf

需要并入站点自己的 `server{}`（宝塔：`/www/server/panel/vhost/nginx/<domain>.conf`）：

- **主机规范化 301**：`apex → www`、`http → https`。改前同一内容有 4 个入口
  （apex/www × http/https）全部 200，属重复内容。
- **并发与限速**：`limit_conn perserver 2000; limit_conn perip 300; limit_rate 0;`

## 复现步骤

```bash
# 1) 产出离线制品（含地图则加 --maps）
node infra/demo/package.cjs --output <release目录> [--maps <地图制品>]

# 2) 叠加 SEO 层
node infra/seo/optimize.cjs <release目录>/wwwroot

# 3) 重新生成校验清单（注意排除 SHA256SUMS 自身，否则自引用必然对不上）
#    见 README 末节「已知坑」
```

服务器侧：

```nginx
# 站点 server{} 内
include /www/deploy/<你的路径>/nginx/demo-locations.seo.conf;   # 取代 demo-locations.conf
include /www/deploy/<你的路径>/nginx/site-server.snippet.conf;  # 或把内容并入
```

改完必须 `nginx -t` 再 reload。

## 验证清单

| 检查 | 期望 |
|---|---|
| `curl -sI https://<域>/` | **无** `X-Robots-Tag` 响应头 |
| 页面内 `robots` meta | `index,follow,max-image-preview:large,...` |
| `404` 页面 | 状态码 404 且 `noindex,follow` |
| `/invite-result` | `noindex, nofollow`，不在 sitemap 里 |
| `rel="canonical"` | 每页自引用，主机与 301 目标一致 |
| `application/ld+json` | 每页 1 块且可 `JSON.parse` |
| `/robots.txt` | `Allow: /` + `Sitemap:` |
| `/sitemap.xml` | 200，条目数 = 可索引页数 |
| `/assets/og-cover.jpg` | 200 `image/jpeg` |
| apex / http 入口 | 301 到规范主机 |
| 未知路径 | 404 |
| `.prbm` 瓦片并发 40 | **全部 200**（若无此项说明并发限制没调） |
| `.prbm` 响应头 | `content-encoding: gzip`（`gzip_static` 生效） |

## 回滚

- 页面层：恢复 SEO 之前的制品目录即可（本层只改 `wwwroot/`）。
- nginx 层：恢复改动前的 vhost 备份并 reload。

## 已知坑（都实际踩过）

1. **`SHA256SUMS` 自引用** —— 生成校验清单时若把 `SHA256SUMS` 自身纳入哈希，
   它记录的"自身哈希"是写入前的旧内容，写完必然不匹配。生成时要排除自身。
2. **地图制品清单字段不兼容** —— 打包器要 `static-release.json`
   （`mode === 'static-only'`、`livePlayers === false`），而地图交付包给的是
   `manifest.json`（`live_players: false`，无 `mode`）。需写桥接清单并**留下推导依据**。
3. **安全扫描禁止 `players.json`** —— 即使内容为空 `{}`，路径命中禁项即抛错，
   打包前需从工作副本移除。
4. **`limit_conn` 默认值会打死地图** —— 宝塔默认 `limit_conn perip 15`，
   BlueMap 高并发瓦片瞬间 503；`limit_rate` 会拉长连接占用时间、显著放大该问题。
   判定：并发请求同一 `.prbm`，若部分 503 且 error log 出现
   `limiting connections by zone "perip"` 即命中。
5. **面板 UI 会覆盖手改的 conf** —— 在宝塔面板改「流量限制」会用面板存档重写
   vhost 的 limit 三行，把修复覆盖掉。
6. **点文件守卫会拦 ACME** —— `demo-locations.conf` 的
   `if ($uri ~ "(^|/)\.") { return 404; }` 在 rewrite 阶段就 404 掉 `/.well-known/...`。
   泛域名证书走 DNS-01 不受影响；将来申请**非泛域名**证书走 HTTP-01 会失败。
