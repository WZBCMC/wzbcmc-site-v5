<?php
declare(strict_types=1);

/**
 * WZBC MC 官网 —— 同站 API（/api/v1/*）
 * ============================================================================
 * 由 nginx 的 location ^~ /api/ 交给 PHP 8.1 执行；官网其余部分是纯静态。
 * 与前端约定见 apps/web/src/scripts/server-status.ts、scripts/invite.ts、
 * components/SkinStats.astro。
 *
 * 优先使用官网独立只读配置，见 README.md。
 * 运维开关（可选，放站点根目录外）：APP_ROOT/config.php 返回数组
 *   ['servers_api_enabled' => bool, 'invite_claim_enabled' => bool]
 * ============================================================================
 */

// ---------- 运行期路径：可用环境变量覆盖，方便本地联调 ----------
$appRoot  = getenv('WZBC_API_ROOT');
$skinEnv  = getenv('WZBC_SKIN_ENV');
$skinBase = getenv('WZBC_SKIN_URL');

define('APP_ROOT', is_string($appRoot) && $appRoot !== '' ? rtrim($appRoot, '/') : '/www/deploy/wzbcmc-api');
define('LOG_DIR', APP_ROOT . '/logs');
define('CACHE_DIR', APP_ROOT . '/cache');
define('SKIN_ENV_PATH', is_string($skinEnv) && $skinEnv !== '' ? $skinEnv : '/www/wwwroot/skin.wzbcmc.cn/.env');
define('SKIN_SITE_URL', is_string($skinBase) && $skinBase !== '' ? rtrim($skinBase, '/') : 'https://skin.wzbcmc.cn');

// ---------- 可调参数 ----------
define('SERVERS_CACHE_TTL', 30);        // 服务器状态缓存；必须远小于前端的 90 秒「新鲜」阈值
define('SKIN_STATS_CACHE_TTL', 300);
define('INVITE_RATE_LIMIT', 5);         // 每 IP 每窗口允许的领取次数
define('INVITE_RATE_WINDOW', 600);      // 窗口长度（秒）
define('INVITE_GLOBAL_LIMIT', 200);     // 全站每小时上限，保护数据库
define('INVITE_GLOBAL_WINDOW', 3600);

// ---------- 运行配置：错误只记录事件号，绝不回显给客户端 ----------
umask(0077);
ini_set('display_errors', '0');
ini_set('log_errors', '0');
function fault(string $tag): void
{
    // Only internal literal tags, no exception messages, request paths or identifiers.
    @error_log('wzbc_api_failure tag=' . $tag . ' event=' . bin2hex(random_bytes(8)));
}

set_exception_handler(static function (Throwable $error): void {
    fault('bootstrap');
    header('X-Content-Type-Options: nosniff');
    http_response_code(503);
    header('Cache-Control: no-store');
    header('Content-Type: application/json; charset=utf-8');
    echo '{"message":"服务暂时不可用，请稍后再试。"}';
});

require __DIR__ . '/lib/Json.php';
require __DIR__ . '/lib/Cache.php';

use WzbcApi\Identity;
use WzbcApi\Db;
use WzbcApi\Json;
use WzbcApi\RateLimit;
use WzbcApi\Servers;
use WzbcApi\Weather;
use WzbcApi\SkinStats;

$path   = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');

// Weather is independent of optional DB, invite and MC configuration.
if ($path === '/api/v1/weather') {
    if ($method !== 'GET') {
        Json::fail(405, 'Method Not Allowed');
    }
    require __DIR__ . '/lib/Weather.php';
    $weather = Weather::response();
    Json::ok($weather['data'], $weather['max_age']);
}

// ---------- 可选运维开关 ----------
$overrides = [];
if (is_file(APP_ROOT . '/config.php')) {
    $loaded = require APP_ROOT . '/config.php';
    if (is_array($loaded)) {
        $overrides = $loaded;
    }
}
define('SERVERS_API_ENABLED', ($overrides['servers_api_enabled'] ?? true) === true);
define('INVITE_CLAIM_ENABLED', ($overrides['invite_claim_enabled'] ?? true) === true);

try {
    if ($path === '/api/v1/invite-applications' || $path === '/api/v1/invite-applications/receipt') {
        require __DIR__ . '/lib/RateLimit.php';
        require __DIR__ . '/lib/SkinClient.php';
        require __DIR__ . '/lib/InviteApplications.php';
        WzbcApi\InviteApplications::handle($overrides, str_ends_with($path, '/receipt'));
    }
    if ($path === '/api/v1/servers') {
        if ($method !== 'GET') {
            Json::fail(405, 'Method Not Allowed');
        }
        handleServers();
    }

    if ($path === '/api/v1/skin-stats') {
        if ($method !== 'GET') {
            Json::fail(405, 'Method Not Allowed');
        }
        handleSkinStats();
    }

    if ($path === '/api/v1/invite-codes/claim') {
        if ($method !== 'POST') {
            Json::fail(405, 'Method Not Allowed');
        }
        handleInviteClaim();
    }

    Json::fail(404, 'Not Found');
} catch (\Throwable $e) {
    fault(match (true) {
        $e instanceof PDOException => 'db_failure',
        $e instanceof JsonException => 'invalid_json',
        default => match ($e->getMessage()) {
            'stats_busy' => 'stats_busy',
            'invalid_key', 'invalid_state', 'invalid_window', 'invalid_stamp' => 'limiter_state',
            'lock_open', 'lock_failed' => 'lock_failed',
            'cache_directory', 'oversize', 'cache_write' => 'cache_write',
            'log_directory', 'audit_write' => 'audit_write',
            default => 'internal',
        },
    });
    Json::fail(503, '服务暂时不可用，请稍后再试。');
}

// ============================================================================
// 处理函数
// ============================================================================

function handleServers(): never
{
    if (!SERVERS_API_ENABLED) {
        Json::fail(503, '服务器状态接口当前未开放。');
    }

    // 没有有效观测的服务器不会出现在 items 里，前端据此显示「状态未知」而不是「离线」。
    require __DIR__ . '/lib/Servers.php';
    $snapshot = Servers::snapshot();
    Json::ok($snapshot, Servers::maxAge($snapshot, SERVERS_CACHE_TTL));
}

function handleSkinStats(): never
{
    require __DIR__ . '/lib/Env.php';
    require __DIR__ . '/lib/Db.php';
    require __DIR__ . '/lib/SkinStats.php';
    $entry = SkinStats::cachedEntry(SKIN_STATS_CACHE_TTL);
    Json::ok(['stats' => $entry['data']], SkinStats::maxAge($entry, SKIN_STATS_CACHE_TTL));
}

/**
 * 邀请码自助领取。
 *
 * 防枚举：未登记和已核销两种情况返回同一条文案，
 * 不给攻击者区分信号。真正的约束在「码本身是否可被推导」，限流只能挡脚本。
 */
function handleInviteClaim(): never
{
    if (!INVITE_CLAIM_ENABLED) {
        Json::fail(503, '邀请码领取服务当前未开放，请联系管理员。');
    }

    // 先做无成本的格式校验，再消耗限流额度：
    // 否则用户打错一次学号就白扣一次配额，5 次打字失误会被锁 10 分钟。
    $raw = file_get_contents('php://input', false, null, 0, 4097);
    if (!is_string($raw) || strlen($raw) > 4096) {
        Json::fail(400, '请求内容无效。');
    }

    $type = strtolower(trim(explode(';', $_SERVER['CONTENT_TYPE'] ?? '')[0]));
    $payload = match ($type) {
        'application/json' => json_decode($raw, true, 8),
        'application/x-www-form-urlencoded' => $_POST,
        default => null,
    };
    if (!is_array($payload)) {
        Json::fail(400, '请求内容无效。');
    }
    require __DIR__ . '/lib/Identity.php';
    $name      = Identity::name($payload['name'] ?? '');
    $studentId = Identity::sid($payload['studentId'] ?? '');

    if ($name === '') {
        Json::fail(400, '请填写姓名。');
    }
    if ($studentId === '') {
        Json::fail(400, '请输入正确的 11 位学号。');
    }

    $ip = $_SERVER['REMOTE_ADDR'] ?? '';
    if (!filter_var($ip, FILTER_VALIDATE_IP)) {
        fault('client_address');
        Json::fail(503, '服务暂时不可用，请稍后再试。');
    }
    require __DIR__ . '/lib/RateLimit.php';
    $limit = RateLimit::admit(inet_pton($ip), $studentId);
    if (!$limit['ok']) {
        inviteLog('THROTTLED', $studentId, $ip);
        Json::fail($limit['status'], '尝试过于频繁，请 ' . (int) ceil($limit['retry_after'] / 60)
            . ' 分钟后再试；若确有困难请联系管理员。', $limit['retry_after']);
    }

    $generic = '未找到可用的邀请码。请确认姓名与学号是否与登记信息一致；如确认无误请联系管理员。';

    try {
        require __DIR__ . '/lib/Env.php';
        require __DIR__ . '/lib/Db.php';
        $code = Db::availableCode(Db::skin(), $name . $studentId);
    } catch (\Throwable $e) {
        fault($e instanceof PDOException ? 'claim_db' : 'claim_config');
        inviteLog('DB-ERROR', $studentId, $ip);
        Json::fail(503, '服务暂时不可用，请稍后再试。');
    }

    if ($code === '') {
        inviteLog('NOT-FOUND', $studentId, $ip);
        Json::fail(404, $generic);
    }

    inviteLog('SUCCESS', $studentId, $ip);
    Json::send(200, ['invite_code' => $code, 'message' => '查询成功。这是你的皮肤站注册邀请码：']);
}

function inviteLog(string $result, string $studentId, string $ip): void
{
    $event = bin2hex(random_bytes(12));
    $day = gmdate('Y-m-d');
    $line = sprintf("%s event=%s outcome=%s subject=%s source=%s\n", gmdate('c'), $event, $result,
        RateLimit::digest('audit-student-' . $day, $studentId), RateLimit::digest('audit-ip-' . $day, $ip));
    if (!is_dir(LOG_DIR) && !@mkdir(LOG_DIR, 0700, true) && !is_dir(LOG_DIR)) {
        throw new RuntimeException('log_directory');
    }
    $path = LOG_DIR . '/claim-' . $day . '.log';
    if ((is_file($path) && !@chmod($path, 0600))
        || @file_put_contents($path, $line, FILE_APPEND | LOCK_EX) !== strlen($line)) {
        throw new RuntimeException('audit_write');
    }
}
