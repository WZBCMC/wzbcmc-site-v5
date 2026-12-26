<?php
declare(strict_types=1);

use WzbcApi\Cache;
use WzbcApi\Weather;

if (PHP_SAPI !== 'cli') {
    exit(1);
}
require_once __DIR__ . '/../api/lib/Cache.php';
require_once __DIR__ . '/../api/lib/Weather.php';

/** One attempt, including headers and body. Never log cURL text or follow redirects. */
function weatherAttempt(int $budgetMs): array
{
    if (!extension_loaded('curl')) {
        throw new RuntimeException('curl_missing');
    }
    $url = 'https://api.open-meteo.com/v1/forecast?latitude=27.9219&longitude=120.7037'
        . '&timezone=Asia%2FShanghai&forecast_days=1&current=temperature_2m,weather_code&daily=sunrise,sunset';
    $curl = curl_init($url);
    $body = '';
    $retry = '';
    $oversized = false;
    if (!$curl || !curl_setopt_array($curl, [
        CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_CONNECTTIMEOUT_MS => min(2500, $budgetMs),
        CURLOPT_TIMEOUT_MS => $budgetMs,
        CURLOPT_HEADERFUNCTION => static function ($handle, string $line) use (&$retry): int {
            if (strncasecmp($line, 'Retry-After:', 12) === 0) {
                $retry = trim(substr($line, 12, 128));
            }
            return strlen($line);
        },
        CURLOPT_WRITEFUNCTION => static function ($handle, string $chunk) use (&$body, &$oversized): int {
            if (strlen($body) + strlen($chunk) > 65536) {
                $oversized = true;
                return 0;
            }
            $body .= $chunk;
            return strlen($chunk);
        },
    ])) {
        throw new RuntimeException('curl_setup');
    }
    $ok = curl_exec($curl);
    if ($oversized) {
        throw new RuntimeException('body_limit');
    }
    if ($ok !== true) {
        $tag = match (curl_errno($curl)) {
            6 => 'dns', 7, 52, 55, 56 => 'connection', 28 => 'timeout',
            35, 51, 58, 60, 77, 83, 90 => 'tls',
            default => 'transport',
        };
        throw new RuntimeException($tag);
    }
    $status = curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
    $type = strtolower(trim(explode(';', (string) curl_getinfo($curl, CURLINFO_CONTENT_TYPE))[0]));
    return [$status, $type, $body, $retry];
}

/** Called inside the weather lock. Backoff never replaces the last good observation. */
function fetchOuhai(?callable $attempt = null, ?callable $clock = null, ?callable $sleep = null): string
{
    $clock ??= static fn() => hrtime(true) / 1e6;
    $attempt ??= 'weatherAttempt';
    $sleep ??= 'usleep';
    $deadline = $clock() + 5000;
    if (Cache::get('weather:backoff') !== null) {
        throw new RuntimeException('backoff');
    }
    for ($n = 1; $n <= 2; ++$n) {
        $remaining = (int) ($deadline - $clock());
        if ($remaining < 1) {
            throw new RuntimeException('timeout');
        }
        try {
            [$status, $type, $body, $retry] = $attempt($remaining);
            if ($clock() > $deadline) {
                throw new RuntimeException('timeout');
            }
            if ($status === 429 || ($status === 503 && $retry !== '')) {
                $seconds = ctype_digit($retry) ? (int) $retry : (int) strtotime($retry) - time();
                Cache::set('weather:backoff', [], max(60, min(86400, $seconds)));
                throw new RuntimeException($status === 429 ? 'http_429' : 'backoff');
            }
            if ($status !== 200) {
                throw new RuntimeException(in_array($status, [502, 503, 504], true) ? 'gateway' : 'http_error');
            }
            if ($type !== 'application/json') {
                throw new RuntimeException('content_type');
            }
            return $body;
        } catch (RuntimeException $error) {
            if ($n === 2 || !in_array($error->getMessage(), ['dns', 'connection', 'gateway'], true)
                || $deadline - $clock() < 500) {
                throw $error;
            }
            $sleep(random_int(100000, 250000));
        }
    }
    throw new RuntimeException('timeout');
}

if (realpath($_SERVER['SCRIPT_FILENAME']) !== __FILE__) {
    return;
}
umask(0077);
define('CACHE_DIR', rtrim(getenv('WZBC_API_ROOT') ?: '/www/deploy/wzbcmc-api', '/') . '/cache');
try {
    exit(Weather::refresh('fetchOuhai') ? 0 : 3);
} catch (Throwable $error) {
    $allowed = ['curl_missing', 'curl_setup', 'dns', 'connection', 'tls', 'timeout', 'body_limit',
        'http_429', 'backoff', 'content_type', 'transport', 'gateway', 'http_error', 'older_observation',
        'weather_size', 'weather_units', 'weather_daily', 'weather_time', 'weather_observation'];
    $tag = $error instanceof JsonException ? 'json_invalid'
        : (in_array($error->getMessage(), $allowed, true) ? $error->getMessage() : 'storage_or_internal');
    fwrite(STDERR, "collector=weather tag=$tag\n");
    exit(1);
}
