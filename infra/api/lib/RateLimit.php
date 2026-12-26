<?php
declare(strict_types=1);

namespace WzbcApi;

final class RateLimit
{
    private const MAX_BYTES = 1048576;

    // Stable across FPM workers and midnight. Audit identifiers rotate separately.
    public static function digest(string $domain, string $value): string
    {
        static $key;
        if ($key === null) {
            $path = Cache::dir() . '/invite.key';
            if (!file_exists($path)) {
                Cache::locked('invite-key', static function () use ($path) {
                    clearstatcache(true, $path);
                    if (!file_exists($path)) {
                        Cache::replace($path, random_bytes(32), true);
                    }
                });
            }
            $secret = @file_get_contents($path, false, null, 0, 33);
            if (!is_string($secret) || strlen($secret) !== 32) {
                throw new \RuntimeException('invalid_key');
            }
            $key = $secret;
        }
        return substr(hash_hmac('sha256', $domain . "\0" . $value, $key), 0, 32);
    }

    public static function admit(string $ip, string $sid): array
    {
        foreach (['ip' => $ip, 'student' => $sid] as $domain => $value) {
            $limit = self::hit(self::digest($domain, $value), INVITE_RATE_LIMIT, INVITE_RATE_WINDOW);
            if (!$limit['ok']) {
                return $limit + ['status' => 429];
            }
        }
        $limit = self::hit('global', INVITE_GLOBAL_LIMIT, INVITE_GLOBAL_WINDOW);
        return $limit + ['status' => $limit['ok'] ? 200 : 503];
    }

    // Bounded file count. Every use prunes expired entries in the same shard.
    public static function hit(string $bucket, int $limit, int $windowSeconds, bool $application = false): array
    {
        $shard = $bucket === 'global' ? 'global' : substr(hash('sha256', $bucket), 0, 2);
        // Shard pruning applies one time window to all entries in a file.
        // Keep applications separate from roster buckets and from other TTLs.
        if ($application) {
            $shard = 'application-' . $windowSeconds . '-' . $shard;
        }
        return Cache::locked('rl-' . $shard, static function () use ($bucket, $limit, $windowSeconds, $shard) {
            $path = Cache::dir() . '/rl-' . $shard . '.json';
            clearstatcache(true, $path);
            $state = [];
            if (file_exists($path)) {
                $raw = @file_get_contents($path, false, null, 0, self::MAX_BYTES + 1);
                if (!$raw || strlen($raw) > self::MAX_BYTES || !is_array($state = json_decode($raw, true, 8, JSON_THROW_ON_ERROR))) {
                    throw new \RuntimeException('invalid_state');
                }
            }
            $now = time();
            $dirty = false;
            foreach ($state as $id => $times) {
                if (!is_array($times) || !array_is_list($times)) {
                    throw new \RuntimeException('invalid_window');
                }
                $state[$id] = array_values(array_filter($times, static function ($t) use ($now, $windowSeconds) {
                    if (!is_int($t)) {
                        throw new \RuntimeException('invalid_stamp');
                    }
                    return $t > $now - $windowSeconds;
                }));
                $dirty = $dirty || count($state[$id]) !== count($times) || !$times;
                if (!$state[$id]) {
                    unset($state[$id]);
                }
            }
            $window = $state[$bucket] ?? [];
            $ok = count($window) < $limit;
            if ($ok) {
                $state[$bucket][] = $now;
            }
            if ($dirty || $ok) {
                $bytes = json_encode($state, JSON_THROW_ON_ERROR);
                if (strlen($bytes) > self::MAX_BYTES) {
                    throw new \RuntimeException('invalid_state');
                }
                Cache::replace($path, $bytes);
            }
            return ['ok' => $ok, 'retry_after' => $ok ? 0 : max(1, min($window) + $windowSeconds - $now)];
        });
    }
}
