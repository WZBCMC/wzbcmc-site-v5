<?php
declare(strict_types=1);

use WzbcApi\MinecraftPing;
use WzbcApi\Servers;

if (PHP_SAPI !== 'cli') {
    exit(1);
}
umask(0077);
$root = getenv('WZBC_API_ROOT') ?: '/www/deploy/wzbcmc-api';
define('CACHE_DIR', rtrim($root, '/') . '/cache');
require __DIR__ . '/../api/lib/Cache.php';
require __DIR__ . '/../api/lib/Servers.php';
require __DIR__ . '/../api/lib/MinecraftPing.php';

try {
    // Keep icon bytes inside the private snapshot, never in cron output.
    $ping = new MinecraftPing();
    $count = Servers::refresh(static function (string $host) use ($ping) {
        try {
            return $ping->probe($host);
        } catch (Throwable $error) {
            $tag = match ($error->getMessage()) {
                'timeout' => 'timeout',
                'dns_failed', 'srv_lookup_failed' => 'dns',
                'invalid_srv', 'non_public_target' => 'target',
                'connect_failed', 'short_read', 'write_failed' => 'transport',
                default => 'packet_or_internal',
            };
            fwrite(STDERR, "collector=mc tag=$tag\n");
            throw $error;
        }
    });
    if ($count === null) {
        exit(3);
    }
    echo "observed=$count\n";
    exit($count > 0 ? 0 : 2);
} catch (Throwable) {
    fwrite(STDERR, "collector=mc tag=storage\n");
    exit(1);
}
