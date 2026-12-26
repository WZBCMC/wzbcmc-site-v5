<?php
declare(strict_types=1);

namespace WzbcApi;

final class Cache
{
    public static function dir(): string
    {
        if (!is_dir(CACHE_DIR) && !@mkdir(CACHE_DIR, 0700, true) && !is_dir(CACHE_DIR)) {
            throw new \RuntimeException('cache_directory');
        }
        return CACHE_DIR;
    }

    // A stable lock inode must never be replaced along with its data.
    public static function locked(string $key, callable $work, bool $nonBlocking = false): mixed
    {
        $handle = @fopen(self::dir() . '/' . $key . '.lock', 'c');
        if (!$handle) {
            throw new \RuntimeException('lock_open');
        }
        try {
            if (!flock($handle, LOCK_EX | ($nonBlocking ? LOCK_NB : 0), $busy)) {
                if ($nonBlocking && $busy) {
                    return null;
                }
                throw new \RuntimeException('lock_failed');
            }
            return $work();
        } finally {
            fclose($handle);
        }
    }

    public static function replace(string $path, string $bytes, bool $durable = false): void
    {
        $tmp = $path . '.' . bin2hex(random_bytes(8)) . '.tmp';
        $handle = @fopen($tmp, 'xb');
        if (!$handle) {
            throw new \RuntimeException('cache_write');
        }
        try {
            if (!@chmod($tmp, 0600)) {
                throw new \RuntimeException('cache_write');
            }
            for ($offset = 0; $offset < strlen($bytes); $offset += $written) {
                $written = @fwrite($handle, substr($bytes, $offset));
                if (!$written) {
                    throw new \RuntimeException('cache_write');
                }
            }
            if (!fflush($handle) || ($durable && !fsync($handle)) || !fclose($handle)
                || !@rename($tmp, $path)) {
                throw new \RuntimeException('cache_write');
            }
        } finally {
            if (is_resource($handle)) {
                fclose($handle);
            }
            if (is_file($tmp)) {
                @unlink($tmp);
            }
        }
    }

    public static function get(string $key, int $limit = 65536): ?array
    {
        return self::readEntry($key, $limit)['data'] ?? null;
    }

    public static function readEntry(string $key, int $limit = 65536): ?array
    {
        $raw = @file_get_contents(self::path($key), false, null, 0, $limit + 1);
        if ($raw === false || strlen($raw) > $limit) {
            return null;
        }
        $entry = json_decode($raw, true, 32);
        return is_int($entry['expires'] ?? null) && $entry['expires'] > time()
            && is_array($entry['data'] ?? null) ? ['data' => $entry['data'], 'expires' => $entry['expires']] : null;
    }

    public static function set(string $key, array $data, int $ttl, int $limit = 65536): int
    {
        $expires = time() + $ttl;
        $raw = json_encode(['expires' => $expires, 'data' => $data],
            JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        if (strlen($raw) > $limit) {
            throw new \RuntimeException('oversize');
        }
        self::dir();
        self::replace(self::path($key), $raw);
        return $expires;
    }

    private static function path(string $key): string
    {
        return CACHE_DIR . '/' . hash('sha256', $key) . '.json';
    }
}
