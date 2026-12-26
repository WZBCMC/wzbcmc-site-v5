# WZBC MC 官网 API

温州商学院 Minecraft 社团官网的同站 API。Base URL：`https://www.wzbcmc.cn`

- 3 个公开 GET 端点（`servers`、`weather`、`skin-stats`）是只读快照，可以直接读取。
- 3 个 POST 端点用于领取、申请和结果查询，仅供用户本人按页面流程操作，受身份核验、同源与限流限制。请勿代他人提交，也不要批量或自动调用。
- 响应是直接的 JSON 对象（无外层包装）。
- 本文的 JSON 均为格式示例，其中的人数、时间、天气、姓名、学号和凭证都不是真实数据，也不代表当前状态。实时情况以接口返回的时间字段为准。
- 机器可读规范：[`/openapi.json`](https://www.wzbcmc.cn/openapi.json)（OpenAPI 3.0.3）。
- API 目录：[`/.well-known/api-catalog`](https://www.wzbcmc.cn/.well-known/api-catalog)（RFC 9727）。

## 端点

| 方法 | 路径 | 用途 | 缓存 |
| --- | --- | --- | --- |
| GET | `/api/v1/servers` | Minecraft 服务器在线状态与 MOTD | 至多 30 秒 |
| GET | `/api/v1/weather` | 温州·瓯海天气或当地时钟 | 至多 60 秒，按状态边界裁剪 |
| GET | `/api/v1/skin-stats` | 皮肤站账号/皮肤统计与最近活跃角色 | 剩余有效期，最多 300 秒 |
| POST | `/api/v1/invite-codes/claim` | 按姓名 + 学号领取皮肤站邀请码 | 无 |
| POST | `/api/v1/invite-applications` | 校外申请 | 无 |
| POST | `/api/v1/invite-applications/receipt` | 私链查询 | 无 |

### GET /api/v1/servers

只读异步快照。90 秒内为 fresh，之后至 600 秒为 stale，过期或未知时省略，不表示离线。

```json
{
  "items": [
    {
      "id": "modded",
      "observed_at": "2026-09-28T02:30:00+00:00",
      "source_route": "line-1",
      "status": "online",
      "freshness": "fresh",
      "players_online": 3,
      "icon": null,
      "motd": "砥志砺行 与时竞进 │ 黄铜协奏曲·星际工厂"
    }
  ],
  "generated_at": "2026-09-28T02:30:00+00:00"
}
```

`observed_at` 超过 10 分钟时前端按「状态未知」处理。错误：`405`（非 GET）、`503`（接口关闭或内部错误）。

每项 icon 为原生 PNG Data URL 或 null，解码上限 32 KiB，长宽各不超过 256 像素。空值请用默认图标。motd 为去色、折行合并后的纯文本，最多 500 字符，前端应按文本渲染。

### GET /api/v1/weather

固定地点，不读取访客定位或查询参数。只读快照，时间为上海时区。雨雪、毛毛雨、雷暴统一映射为 rain，其次日落前后 30 分钟为 dusk，其余按日出日落返回 day 或 night。is_day 单独表示当前是否在日照时段。

有效观测的 source 为 open-meteo，temperature_c 为摄氏温度，weather_code 为 WMO 整数，observed_at 为 ISO 8601。超过 20 分钟标记 stale。超过两小时、缺失或无效时，按当地 06:00 日出、18:00 日落返回时钟状态，示例如下。

~~~json
{
  "state": "dusk",
  "is_day": false,
  "temperature_c": null,
  "weather_code": null,
  "location": "温州·瓯海",
  "observed_at": null,
  "stale": true,
  "source": "clock-fallback",
  "attribution": { "name": "Open-Meteo", "license": "CC BY 4.0", "url": "https://open-meteo.com/" }
}
~~~

展示天气数据时请署名 [Open-Meteo](https://open-meteo.com/) 并注明 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 和状态归类处理。兜底时勿展示虚构天气。

### GET /api/v1/skin-stats

```json
{
  "stats": {
    "users": 64,
    "players": 64,
    "skins": 64,
    "capes": 6,
    "recent_players": [{ "name": "Steve", "avatar_url": "https://skin.wzbcmc.cn/avatar/player/Steve?size=64&3d" }],
    "skin_url": "https://skin.wzbcmc.cn",
    "queried_at": "2026-09-28T02:30:00+00:00"
  }
}
```

只读会话查询皮肤站数据库。错误：`405`、`503`。

### POST /api/v1/invite-codes/claim

请求体（`application/json` 或表单）：

```json
{ "name": "Demo", "studentId": "00000000000" }
```

- 接受 `application/json` 和 `application/x-www-form-urlencoded`，其他类型或格式错误返回 `400`。
- `studentId` 去除首尾 ASCII 空格后必须是 11 位 ASCII 数字，`name` 拒绝 C0 与 DEL 控制字符（`400`），去除空白后须为 1 至 30 个 Unicode 字符。
- 成功：`200` → `{"invite_code": "...", "message": "..."}`。
- 未登记、已领走等情况统一返回 `404` 与同一条防枚举文案。
- 限流：每 IP 和每学号分别每 10 分钟 5 次（`429`，Retry-After 为秒数）；全站每小时 200 次（`503`，仅全站限流时带 `Retry-After` 秒数）。
- 其它错误：`413`（超过网关 4 KiB 上限）、`400`（格式）、`405`（非 POST）、`503`（服务关闭/数据库错误）。
- **隐私**：应用审计记录时间、事件号、结果和每日变化的学号与 IP 假名。

### POST /api/v1/invite-applications

仅限官网同源 JSON。浏览器先用 Web Crypto 独立随机生成 32 字节凭证及 16 字节幂等键，都转为小写 hex。请求头 Idempotency-Key 传 32 字符键。receiptTokenHash 是凭证的 64 字符 ASCII 文本的 SHA-256 小写 hex 摘要。下例为格式占位，不可复用。

```json
{"displayName":"Guest","email":"guest@example.test","reason":"申请参与建造\n希望协助校园地图维护","receiptTokenHash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}
```

称呼 1–40 字，邮箱可省略，非空时须为有效邮箱且最多 254 字节。称呼与邮箱禁止换行及所有控制字符。申请说明允许分段，CRLF 和 CR 均转为 LF，去除首尾空白后须为 1–500 字。禁止制表符、NUL 及其余控制字符。返回 200 与 16 位小写 hex 的 ref。凭证由浏览器保留，成功后本地拼接 /invite-result#凭证，提醒申请人保存，遗失无法用邮箱查询。重试保持凭证、内容和幂等键不变。每 IP 每 10 分钟 5 次，每邮箱或无邮箱时每摘要 3 次，全站每小时 100 次。

### POST /api/v1/invite-applications/receipt

```json
{"token":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}
```

只允许 JSON 正文传凭证，禁止放进路径、查询串和日志。页面读出 fragment 后立即清除地址栏片段，关闭第三方脚本与统计，设置 no-referrer 和 no-store。每分钟 IP 60 次、凭证 12 次。返回 status 与 expiresAt（Unix 秒）。pending 等待 7 天，approved 附 invite_code 和固定 registerUrl，rejected 附 publicReason（纯文本），决定后保留 48 小时。核销变 used，过期变 expired。未找到凭证返回 404。

两个接口均要求同源 Origin、JSON、无查询参数且最多 4096 字节。400 格式错误，403 来源或权限错误，401 仅表示查询上游拒绝访问，405 方法错误，409 冲突，413 过大，429 按 Retry-After 秒数等待，503 暂不可用（包括提交时服务端密钥失配，无需访客登录）。仅对超时、429、503 使用相同数据有限重试。响应 private, no-store。

## 约定

- 网关拒绝可能没有 JSON。应用错误响应统一为 `{"message": "..."}`。
- 限流按服务器实际收到的连接地址计算，不采信请求头里自报的地址（如 `X-Forwarded-For`）。
- GET 200 响应带 `Cache-Control: public, max-age=<缓存秒数>`；领取和错误响应 `no-store`。

问题反馈：`wzbcminecraftclub@163.com`。
