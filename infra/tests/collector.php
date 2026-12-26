<?php
declare(strict_types=1);

use WzbcApi\MinecraftPing;

require __DIR__ . '/../tools/collect-weather.php';
require __DIR__ . '/../api/lib/Servers.php';
require __DIR__ . '/../api/lib/MinecraftPing.php';

function verify(bool $ok): void
{
    global $checks;
    if (!$ok) {
        throw new RuntimeException('collector assertion ' . ($checks + 1));
    }
    ++$checks;
}

function fails(callable $fn, string $expected): void
{
    try {
        $fn();
    } catch (RuntimeException $error) {
        verify($error->getMessage() === $expected);
        return;
    }
    throw new RuntimeException('expected ' . $expected);
}

$checks = 0;
define('CACHE_DIR', sys_get_temp_dir() . '/weather-test-' . bin2hex(random_bytes(8)));
mkdir(CACHE_DIR, 0700);
try {
    $host = 'mc.wzbcmc.cn';
    $ips = ['1.1.1.1', '1.1.1.1', '8.8.8.8', '9.9.9.9', '8.8.4.4'];
    $now = 0;
    $calls = [];
    $winner = '8.8.8.8';
    $dnsTime = 1;
    $ping = new MinecraftPing(
        static function () use (&$ips, &$now, &$dnsTime) {
            $now += $dnsTime;
            return [$ips, 25565];
        },
        static function ($name, $ip, $port, $until) use (&$calls, &$winner, &$now) {
            $calls[] = [$ip, $until];
            if ($ip !== $winner) {
                $now = $until;
                throw new RuntimeException('connect_failed');
            }
            return ['players_online' => 0];
        },
        static function () use (&$now) { return $now; }
    );
    verify($ping->probe($host)['players_online'] === 0);
    verify($calls === [['1.1.1.1', 1.5], ['8.8.8.8', 2.0]]);
    $winner = $ips[0];
    $calls = [];
    $ping->probe($host);
    verify(count($calls) === 1);
    $winner = 'none';
    $calls = [];
    $start = $now;
    fails(fn() => $ping->probe($host), 'connect_failed');
    verify(count($calls) === 3 && $now === $start + 2.5);
    $calls = [];
    $dnsTime = 2.5;
    fails(fn() => $ping->probe($host), 'timeout');
    $dnsTime = 0;
    foreach (['192.168.1.1', '169.254.1.1', '127.0.0.1', '8.8.8.08', '::1', '0.0.0.0', '100.64.1.1'] as $bad) {
        $ips[] = $bad;
        fails(fn() => $ping->probe($host), 'non_public_target');
        array_pop($ips);
    }
    verify(!$calls);
    $now = 0;
    $clock = static function () use (&$now) { return $now; };
    $sleep = static function ($us) use (&$now) { $now += $us / 1000; };
    $budgets = [];
    $fetch = static function ($budget) use (&$now, &$budgets) {
        $budgets[] = $budget;
        $now += 1000;
        return [count($budgets) === 1 ? 502 : 200, 'application/json', '{}', ''];
    };
    verify(fetchOuhai($fetch, $clock, $sleep) === '{}');
    verify($budgets[0] === 5000 && $budgets[1] >= 3750 && $budgets[1] <= 3900);
    foreach (['dns' => 2, 'connection' => 2, 'tls' => 1, 'timeout' => 1, 'body_limit' => 1] as $tag => $expected) {
        $attempts = 0;
        $fail = static function () use ($tag, &$attempts) {
            ++$attempts;
            throw new RuntimeException($tag);
        };
        fails(fn() => fetchOuhai($fail, $clock, $sleep), $tag);
        verify($attempts === $expected);
    }
    $slow = static function () use (&$now) {
        $now += 5001;
        return [200, 'application/json', '{}', ''];
    };
    fails(fn() => fetchOuhai($slow, $clock, $sleep), 'timeout');
    fails(fn() => fetchOuhai(fn() => [200, 'text/html', '', '']), 'content_type');
    fails(fn() => fetchOuhai(fn() => [429, '', '', '900']), 'http_429');
    fails(fn() => fetchOuhai(fn() => throw new RuntimeException('unexpected')), 'backoff');
    echo "collector checks passed: $checks\n";
} finally {
    foreach (glob(CACHE_DIR . '/*') as $path) {
        unlink($path);
    }
    rmdir(CACHE_DIR);
}
