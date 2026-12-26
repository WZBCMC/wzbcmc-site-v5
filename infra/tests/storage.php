<?php
declare(strict_types=1);

namespace WzbcApi;

// Intercept only this process's unqualified storage calls. Never install these shims on a web host.
function fwrite($handle, string $bytes): int|false
{
    return match ($GLOBALS['fault']) {
        'zero' => 0,
        'partial' => \fwrite($handle, substr($bytes, 0, 3)),
        default => \fwrite($handle, $bytes),
    };
}

function fflush($handle): bool
{
    return $GLOBALS['fault'] !== 'flush' && \fflush($handle);
}

function fsync($handle): bool
{
    return $GLOBALS['fault'] !== 'sync' && \fsync($handle);
}

function rename(string $from, string $to): bool
{
    return $GLOBALS['fault'] !== 'rename' && \rename($from, $to);
}

require __DIR__ . '/../api/lib/Cache.php';
require __DIR__ . '/../api/lib/RateLimit.php';

define('CACHE_DIR', sys_get_temp_dir() . '/wzbc-io-' . bin2hex(random_bytes(8)));
mkdir(CACHE_DIR, 0700);
try {
    $path = CACHE_DIR . '/sample';
    $fault = 'partial';
    Cache::replace($path, 'original-value', true);
    foreach (['zero', 'flush', 'sync', 'rename'] as $fault) {
        try {
            Cache::replace($path, 'new-value', true);
            throw new \LogicException('write should fail');
        } catch (\RuntimeException $error) {
            if ($error->getMessage() !== 'cache_write' || file_get_contents($path) !== 'original-value'
                || glob(CACHE_DIR . '/*.tmp')) {
                throw new \LogicException('snapshot or temp invariant failed');
            }
        }
    }
    $fault = '';
    file_put_contents(CACHE_DIR . '/invite.key', 'invalid');
    try {
        RateLimit::digest('test', 'test');
        throw new \LogicException('damaged key was accepted');
    } catch (\RuntimeException $error) {
        if ($error->getMessage() !== 'invalid_key' || file_get_contents(CACHE_DIR . '/invite.key') !== 'invalid') {
            throw new \LogicException('unexpected key replacement');
        }
    }
    echo "storage partial writes, failures, cleanup and key checks passed\n";
} finally {
    foreach (glob(CACHE_DIR . '/*') as $path) {
        unlink($path);
    }
    rmdir(CACHE_DIR);
}
