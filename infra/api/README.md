# WZBC MC 官网 —— 同站 API（`/api/v1/*`）

官网其余部分是**纯静态**；只有 `/api/` 前缀交给 PHP 执行。本目录是这套 API 的源码，
部署位置与静态制品**互相独立**（静态制品由 `infra/demo/package.cjs` 产出，
且其安全扫描会拒绝 `.php`，所以 API 不能放进 release 的 `wwwroot`）。

## 端点

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/v1/servers` | 游戏服务器状态。结构严格对齐 `apps/web/src/scripts/server-status.ts` 的解析器 |
| GET | `/api/v1/weather` | 固定瓯海天气，只读本地缓存，失效按时钟兜底 |
| GET | `/api/v1/skin-stats` | 皮肤站概况（用户数 / 角色数 / 皮肤数 / 最近活跃 8 人） |
| POST | `/api/v1/invite-codes/claim` | 邀请码自助领取，body `{"name","studentId"}` |
| POST | `/api/v1/invite-applications` | 官网校外申请，独立开关 |
| POST | `/api/v1/invite-applications/receipt` | 临时私链查询，独立开关 |

## 校外申请部署

依据 SkinNexus 3506282 的 docs/invite-applications.md。参见 [浏览器契约](../../apps/web/public/api-docs.md)。无需 SMTP。PHP 8.2 需 curl、mbstring，沿用服务器私有 WZBC_API_ROOT、Cache::locked 与 RateLimit::digest。分片按窗口独立，名单领取不消耗新配额。限流采用单机本地文件，多机部署须额外设置统一入口限流。

1. 先在 Skin 应用迁移 0037，确认有效管理员、注册域、可信代理和邀请码开关。Skin 公网 Nginx 设置 `location ^~ /internal/ { return 404; }`，Go 监听回环或受防火墙限制的私网，跨机通过独立受限 HTTPS 入口。不能通过公网反代开放内部提交。官网 Nginx 沿用 /api/ 固定重写、4k 上限、fastcgi_intercept_errors off。对申请与私链关闭 CDN 缓存、请求体记录、诊断和携参日志，网关 413 可能不是 JSON。
2. 在站外 config.php 配置 invite_origins 精确来源列表（无尾斜线），skin_internal_url 只允许 127.0.0.1 HTTP 或 HTTPS 源，skin_register_url 必须等于 Skin 实际公开注册 URL。默认连接上限 700 ms，总超时 skin_timeout_ms 2500 ms（可配 250–5000）。反代必须校验 Host 与协议，正确设置 REMOTE_ADDR，丢弃外部伪造 IP 头。仅查询时由 PHP 重建 X-Forwarded-For，Skin 只信任指定代理。禁用指向外部的自动重定向、环境代理和浏览器凭据透传。
3. FPM 单独注入 WZBC_SKIN_INVITE_KEY_ID 与 WZBC_SKIN_INVITE_SECRET，分别对应 SKIN_INVITE_KEY_ID 和 SKIN_INVITE_SECRET。前者 1–32 位小写字母数字或短横线，后者独立随机 32 字节的小写 hex。密钥不得写入仓库、浏览器或日志。先配置查询 invite_receipt_enabled，再开提交 invite_application_enabled，均严格布尔且默认关闭。最后开放官网表单（构建开关 PUBLIC_INVITE_RECEIPT_ENABLED、PUBLIC_INVITE_APPLICATION_ENABLED，步骤见 [运维手册](../../docs/OPERATIONS.md) 的「校外申请上线与停用」）。回退先停新提交，保留查询及清理至少 9 天并确认存量已过期。
4. PHP 将 receiptTokenHash 映射到 Go receiptHash，固定顺序编码 JSON，复用同一字节串签名及发送。七行分别为来源、Unix 秒、16 字节随机 nonce 的小写 hex、POST、/internal/v1/invite-applications、幂等键、请求体 SHA-256 小写 hex，LF 连接无末尾换行，以解码后的密钥做 HMAC-SHA256。skin_retry_once 默认关，开启后连接失败、超时或 503 最多重试一次，重新取时间并换 nonce。合法旧 nonce 返回 409。提交签名失配时 Skin 返回 401，PHP 不重试，统一返回通用 503。先检查密钥、来源 ID 与两端时钟。签名前将说明中的 CRLF 和 CR 统一为 LF，其余控制字符仍被拒绝。提交和查询仅返回白名单字段，故障日志只有固定标签和事件号。
5. 官网前端建议用同源 PHP 查询。直连仅用于 Skin 同源页面或受信服务，直接 POST /api/v1/invite-applications/receipt，正文不变。不要为此开放跨域凭据。前端只在固定注册域展示链接。测试用 Python 3.10+ 运行 infra/tests/invite-e2e.py --php <php路径> --php-ext <扩展目录> --skin <Skin仓库>，在可写临时工作目录执行。脚本需要 Go 及干净的 3506282 源码，临时进程只监听回环，等待真实清理任务约一分钟。

## 运行边界

PHP 8.1/8.2，启用 mbstring、pdo_mysql、ctype、JSON。仅部署 index.php 和 lib/ 到站点 api/。
使用 [固定入口](../nginx/api-locations.conf)，保留 fastcgi_intercept_errors off。
面板重写 vhost 后复查。WZBC_API_ROOT 默认 /www/deploy/wzbcmc-api，在站点外预建
cache/ 和 logs/，由专用 FPM 用户拥有，目录 0700，文件 0600，单机本地文件系统。
config.php 参见 config.example.php，两个开关默认开启，关闭返回 503。
不要清空 cache/，其中有跨进程 HMAC 密钥和限流状态。

### 独立只读连接

FPM 池必须显式设置 `WZBC_DB_ENV`，指向站点根目录外的 SkinNexus MySQL 专用只读配置文件（绝对路径）。
使用简单 KEY=VALUE，不做变量替换。必填 DB_HOST、DB_PORT、DB_DATABASE、DB_USERNAME、DB_PASSWORD。
SkinNexus 表无前缀，DB_PREFIX 可省略，默认空字符串。路径未设置、文件不可读或缺少必填键时，需要查库的请求返回 503，不回退到旧站配置。
保留本机来源限制和 `SET SESSION TRANSACTION READ ONLY`。

官网只读账户的 SELECT 列为 `invitation_codes(description,used_by,code)`（按 `ORDER BY id` 取首条，按列授权还须包含 `invitation_codes.id`）、`users(id,permission,last_sign_at,updated_at)`、`players(id,uid,name,created_at,updated_at)` 和 `textures(type)`。无需授权 `invite_applications`、`ygg_tokens` 或 `web_sessions`。

皮肤和披风分别按 `type='skin'` 和 `type='cape'` 统计。最近角色按角色更新时间排序，缺失时依次取用户签到时间、用户更新时间、角色创建时间，同一时间按角色 ID 降序，最多 8 个。封禁用户不计入用户数和最近角色，角色总数仍统计全表。
统计缓存最多 300 秒，下游按剩余秒数裁剪，冷请求由非阻塞锁内二次检查保护，忙时若仍无缓存返回 503。
名单领取只查匹配且非空的 description 和 used_by = 0，不核销、不返回校外审批生成的 NULL 描述码。

### 状态快照

按 [运维步骤](../../docs/OPERATIONS.md#异步采集与切换) 在每分钟第 0 和 30 秒运行
php infra/tools/collect-status.php，CLI 与 FPM 共用站外缓存目录。禁止把 tools/ 放进站点。
只探测固定目录中的主备线路，验证 SRV 目标的 IPv4 公网地址后固定连接 IP。
单包限 64 KiB，双服快照限 128 KiB，其他缓存仍限 64 KiB。每项 icon 仅接受规范 Base64 的 PNG（32 KiB、边长不超过 256 像素，检查签名、分块和 CRC），不合规则为 null。Web 不同步探测，即使首次无快照也返回 200 与空 items。
探测失败保留最后成功观测，90 秒内 fresh，之后至 600 秒 stale，未来或超期数据省略。
generated_at 为响应生成时间，判断新鲜度只用 observed_at。人数零是有效观测。

### 瓯海天气

站外 CLI 每 10 分钟运行 php infra/tools/collect-weather.php，需 cURL 和可信 CA。
只请求固定 HTTPS Open-Meteo Forecast，禁止重定向，连接最多 2.5 秒、含重试总计 5 秒、单次响应上限 64 KiB。
失败不替换上次有效快照。GET 不调用网络也不创建缓存目录，忽略所有查询参数。
以观测时间计，20 分钟内新鲜，至两小时为旧数据，之后以 Asia/Shanghai 06:00 和 18:00
代替日出日落。雨雪雷暴优先，日落前后半小时为 dusk。详见 [接口契约](../../apps/web/public/api-docs.md)。

### 领取与审计

接受 JSON 与 URL 编码表单，其他类型返回 400。请求上限 4 KiB。姓名去空白后 1–30 字符，拒绝控制字符，学号为 11 位数字字符串。
先校验格式，再按 REMOTE_ADDR、学号各 5 次/600 秒，最后按全站 200 次/小时检查。
不信任转发头。局部拒绝返回 429 和 Retry-After 秒数，全局耗尽或锁、存储故障返回 503。
滑窗分片加锁并在访问时清理过期项，单分片 1 MiB 上限，状态异常时关闭领取。查无记录和已核销统一 404。所有领取响应 no-store。
查询不核销，历史弱码需另行核对分发情况，禁止自动重发。

logs/claim-YYYY-MM-DD.log 仅含 UTC 时间、随机事件号、结果和按日变化的截断 HMAC。
这是可关联的假名数据。设置站外留存策略，按批准期限清除旧日志，旧明文日志需另行受控处置。
上线前同步邀请页隐私告知，并核查 Nginx/FPM 访问日志策略。

## 导入工具

SkinNexus 原生 `invitation_codes` 表没有 `code` 单列唯一索引。可直接通过 SkinNexus 管理后台添码。使用 `import-invite-codes.php` 批量导入前，必须确认已有完整的 `UNIQUE(code)` 并通过预检。

仅限授权 CLI 操作员，使用独立 SELECT/INSERT 账户和 InnoDB，其他发码方须共用
MySQL 命名锁或停止写入。私有 WZBC_IMPORT_STATE 默认 /www/deploy/wzbcmc-import，
保持可持久化且不与 FPM 共享。预演会创建本地密钥和锁，不写业务表。

必须使用严格 SQL 模式、InnoDB 基表、完整单列 code 唯一索引和可写的必需列。
code 为至少 32 字符的 CHAR/VARCHAR，description 为至少 41 字符的 utf8mb4 文本，
generated_at 为时间戳或日期时间，used_by 为整数。description 不需要唯一索引。
预检仅检查元数据，不验证写权限。预演和提交在命名锁与事务内再次检查。

~~~sh
php infra/tools/import-invite-codes.php --env "$IMPORT_CONFIG" --preflight
php infra/tools/import-invite-codes.php --env "$IMPORT_CONFIG" --csv "$ROSTER"
php infra/tools/import-invite-codes.php --env "$IMPORT_CONFIG" --csv "$ROSTER" --commit "$BATCH"
php infra/tools/import-invite-codes.php --env "$IMPORT_CONFIG" --csv "$ROSTER" --reconcile
~~~

BATCH 取预演返回的 batch，绑定目标与规范化排序后的名单。CSV 使用 UTF-8 姓名和学号列，
重复学号或格式错误整批拒绝。只允许 random，使用 16 字节强随机生成 32 位 hex。
事务内复查完整 description，已有记录包括已使用码均跳过。学号相同但姓名不同时中止并人工核对。成功批次重放返回零，pending 表示提交状态不确定，先对账，禁止直接删除标记重试。

每个目标使用一个独立持久目录。目录内任一非 done 的 .batch 标记阻止继续导入。
--reconcile 仅返回缺失、已用、未用和重复的数量，不更改标记，数量本身不能证明归属。
提交确认后释放锁失败与提交不确定分开处理。密钥与账本文件在替换前执行 fsync，
仍不能保证目录项断电持久性或跨数据库原子性。

## 本地离线验证

在仓库根执行以下检查。snapshots.php 独立启动时复用完整 backend 夹具，计数不叠加。
测试注入的 commit_unknown 表示故意模拟丢失提交回执，以退出状态为准。

~~~sh
php infra/tests/backend.php
php infra/tests/snapshots.php
php infra/tests/collector.php
php infra/tests/storage.php
node infra/tests/http.cjs
node infra/tests/contract.cjs
node infra/tests/preview.cjs
~~~

可选 node infra/tests/benchmark.cjs 需要本地保留 a831840，比较回环热统计与多进程满窗拒绝。
CI 使用 runner 预装 PHP，需 mbstring、pdo_sqlite、pdo_mysql、ctype、curl 和 zlib。
Node 测试（Node 24，默认调用 PATH 下的 php，可用 TEST_PHP 指定）。使用合成数据、内存 SQLite、
临时目录及回环 HTTP，不访问生产。MySQL 命名锁、FPM 和实际 SRV 需在隔离环境另验。
