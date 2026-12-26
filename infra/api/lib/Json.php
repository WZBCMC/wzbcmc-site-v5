<?php
declare(strict_types=1);

namespace WzbcApi;

/** JSON 响应输出。不在响应体里暴露内部错误细节。 */
final class Json
{
    /** @param array<string, mixed> $payload */
    public static function send(int $status, array $payload, ?int $cacheSeconds = null): never
    {
        $body = json_encode($payload, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        header('X-Content-Type-Options: nosniff');
        if ($cacheSeconds !== null && $status === 200) {
            header('Cache-Control: public, max-age=' . $cacheSeconds);
        } else {
            header('Cache-Control: no-store');
        }

        echo $body;
        exit;
    }

    /** @param array<string, mixed> $payload */
    public static function ok(array $payload, ?int $cacheSeconds = null): never
    {
        self::send(200, $payload, $cacheSeconds);
    }

    public static function fail(int $status, string $message, ?int $retryAfter = null): never
    {
        if ($retryAfter !== null) {
            header('Retry-After: ' . max(1, $retryAfter));
        }
        self::send($status, ['message' => $message]);
    }
}
