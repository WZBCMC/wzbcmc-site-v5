<?php
declare(strict_types=1);

namespace WzbcApi;

final class InviteApplications
{
    public static function handle(array $cfg, bool $receipt): never
    {
        try {
            if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
                header('Allow: POST');
                self::reply(405);
            }
            if (($cfg[$receipt ? 'invite_receipt_enabled' : 'invite_application_enabled'] ?? false) !== true) {
                self::reply(503, ['message' => '校外申请服务暂未开放。']);
            }
            if (!$receipt && (empty($cfg['skin_invite_key_id']) || empty($cfg['skin_invite_secret']))) {
                self::reply(503);
            }
            $origin = $_SERVER['HTTP_ORIGIN'] ?? '';
            $host = $_SERVER['HTTP_HOST'] ?? '';
            if (!preg_match('~\A(?:https://[a-zA-Z0-9.-]+|http://127\.0\.0\.1)(?::[1-9][0-9]{0,4})?\z~', $origin)
                || !in_array($origin, $cfg['invite_origins'] ?? [], true)
                || explode('://', $origin, 2)[1] !== $host
                || ($_SERVER['HTTP_SEC_FETCH_SITE'] ?? 'same-origin') !== 'same-origin') {
                self::reply(403);
            }
            if (str_contains($_SERVER['REQUEST_URI'], '?')
                || strtolower(trim(explode(';', $_SERVER['CONTENT_TYPE'] ?? '')[0])) !== 'application/json') {
                self::reply(400);
            }
            $ip = $_SERVER['REMOTE_ADDR'] ?? '';
            if (!filter_var($ip, FILTER_VALIDATE_IP)) {
                self::reply(503);
            }
            $raw = file_get_contents('php://input', false, null, 0, 4097);
            if (!is_string($raw) || strlen($raw) > 4096) {
                self::reply(413);
            }
            $in = json_decode($raw, true, 4);
            $allowed = $receipt ? ['token'] : ['displayName','email','reason','receiptTokenHash'];
            if (!is_array($in) || array_diff(array_keys($in), $allowed)) {
                self::reply(400);
            }
            foreach ($in as $field => $value) {
                if (!is_string($value)) {
                    self::reply(400);
                }
                if ($field === 'reason') {
                    // Keep textarea paragraphs and sign the same bytes across platforms.
                    $in[$field] = str_replace(["\r\n", "\r"], "\n", $value);
                    $value = str_replace("\n", '', $in[$field]);
                }
                if (preg_match('/\p{Cc}/u', $value)) {
                    self::reply(400);
                }
            }
            $credential = $in[$receipt ? 'token' : 'receiptTokenHash'] ?? '';
            if (!preg_match('/\A[a-f0-9]{64}\z/', $credential)) {
                self::reply(400);
            }
            $key = null;
            if ($receipt) {
                self::quota('lookup-ip', inet_pton($ip), 60, 60);
                self::quota('lookup-token', hash('sha256', $credential), 12, 60);
                $payload = ['token' => $credential];
            } else {
                $key = $_SERVER['HTTP_IDEMPOTENCY_KEY'] ?? '';
                $name = self::field($in['displayName'] ?? '', 40);
                $reason = self::field($in['reason'] ?? '', 500);
                $email = trim($in['email'] ?? '');
                if (!preg_match('/\A[a-f0-9]{32}\z/', $key) || strlen($email) > 254
                    || ($email !== '' && !filter_var($email, FILTER_VALIDATE_EMAIL))) {
                    self::reply(400);
                }
                self::quota('submit-ip', inet_pton($ip), 5, 600);
                self::quota('submit-contact', $email === '' ? $credential : strtolower($email), 3, 600);
                self::quota('all', 'applications', 100, 3600);
                $payload = ['displayName' => $name, 'email' => $email, 'reason' => $reason, 'receiptHash' => $credential];
            }
            $body = json_encode($payload, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            [$status, $out] = (new SkinClient($cfg))->send($body, $ip, $key);
            if ($status === 429) {
                header('Retry-After: 60');
            }
            self::reply($status, $out);
        } catch (\Throwable $e) {
            \fault('invite_application');
            self::reply(503);
        }
    }

    private static function field(string $value, int $max): string
    {
        $value = preg_replace('/^\s+|\s+$/u', '', $value);
        if ($value === '' || mb_strlen($value, 'UTF-8') > $max) {
            self::reply(400);
        }
        return $value;
    }

    private static function quota(string $scope, string $value, int $limit, int $seconds): void
    {
        $bucket = RateLimit::digest('application-' . $scope, $value);
        $hit = RateLimit::hit($bucket, $limit, $seconds, true);
        if (!$hit['ok']) {
            header('Retry-After: ' . $hit['retry_after']);
            self::reply(429);
        }
    }

    private static function reply(int $status, array $data = []): never
    {
        if (!$data) {
            $data = ['message' => match ($status) {
                400 => '请检查申请字段或私链格式。',
                401, 403 => '请求未获授权。',
                404 => '未找到该私链。',
                405 => '仅支持 POST。',
                409 => '申请冲突，请核对原始申请或使用原私链。',
                413 => '请求超过 4096 字节。',
                429 => '请求过于频繁，请稍后再试。',
                default => '校外申请服务暂时不可用，请稍后重试。',
            }];
        }
        http_response_code($status);
        header('Cache-Control: private, no-store');
        header('Referrer-Policy: no-referrer');
        header('X-Content-Type-Options: nosniff');
        header('Content-Type: application/json; charset=utf-8');
        echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        exit;
    }
}
