<?php
declare(strict_types=1);

namespace WzbcApi;

final class Servers
{
    /** @var list<array{id: string, routes: list<array{id: string, address: string}>}> */
    public const CATALOG = [
        ['id' => 'modded', 'routes' => [
            ['id' => 'line-1', 'address' => 'mc.wzbcmc.cn'],
            ['id' => 'line-2', 'address' => 'mc-2.wzbcmc.cn'],
        ]],
        ['id' => 'build', 'routes' => [
            ['id' => 'primary', 'address' => 'build.wzbcmc.cn'],
        ]],
    ];

    private const KEY = 'servers:snapshot:v2';

    private const MAX_SNAPSHOT = 131072;

    // Validate at both trust boundaries, including reads of persisted snapshots.
    public static function icon(mixed $value): ?string
    {
        $prefix = 'data:image/png;base64,';
        if (!is_string($value) || strlen($value) > 43714 || !str_starts_with($value, $prefix)) {
            return null;
        }
        $base64 = substr($value, strlen($prefix));
        $png = base64_decode($base64, true);
        if ($png === false || strlen($png) > 32768 || base64_encode($png) !== $base64
            || !str_starts_with($png, "\x89PNG\r\n\x1a\n")) {
            return null;
        }
        // Bound pixel dimensions, reject truncated chunks, bad CRCs and trailing bytes.
        $chunks = 0;
        $hasData = false;
        for ($pos = 8; $pos + 12 <= strlen($png); $pos += $length + 12) {
            $length = unpack('N', substr($png, $pos, 4))[1];
            $type = substr($png, $pos + 4, 4);
            if (++$chunks > 256 || !preg_match('/^[A-Za-z]{4}$/D', $type) || $length > strlen($png) - $pos - 12
                || hash('crc32b', substr($png, $pos + 4, $length + 4), true) !== substr($png, $pos + 8 + $length, 4)) {
                return null;
            }
            if ($pos === 8) {
                if ($type !== 'IHDR' || $length !== 13) {
                    return null;
                }
                [$width, $height] = array_values(unpack('N2', substr($png, 16, 8)));
                $depths = [0 => [1, 2, 4, 8, 16], 2 => [8, 16], 3 => [1, 2, 4, 8], 4 => [8, 16], 6 => [8, 16]];
                if (!in_array(ord($png[24]), $depths[ord($png[25])] ?? [], true)
                    || ord($png[26]) !== 0 || ord($png[27]) !== 0 || ord($png[28]) > 1) {
                    return null;
                }
                if (min($width, $height) < 1 || max($width, $height) > 256) {
                    return null;
                }
            } elseif ($type === 'acTL' || (ctype_upper($type[0]) && !in_array($type, ['PLTE', 'IDAT', 'IEND'], true))) {
                return null;
            }
            if ($type === 'IDAT' && $length > 0) {
                $hasData = true;
            }
            if ($type === 'IEND') {
                return $hasData && $length === 0 && $pos + 12 === strlen($png) ? $value : null;
            }
        }
        return null;
    }

    public static function snapshot(?int $now = null): array
    {
        $now ??= time();
        $data = Cache::get(self::KEY, self::MAX_SNAPSHOT);
        $items = [];
        foreach (self::CATALOG as $server) {
            $row = $data[$server['id']] ?? null;
            if (!is_int($row['time'] ?? null) || $row['time'] > $now || $now - $row['time'] > 600
                || !in_array($row['route'] ?? null, array_column($server['routes'], 'id'), true)
                || !is_int($row['online'] ?? null) || $row['online'] < 0 || $row['online'] > 1000000
                || !is_string($row['motd'] ?? null) || mb_strlen($row['motd'], 'UTF-8') > 500) {
                continue;
            }
            $items[] = [
                'id' => $server['id'],
                'observed_at' => gmdate('c', $row['time']),
                'source_route' => $row['route'],
                'status' => 'online',
                'freshness' => $now - $row['time'] <= 90 ? 'fresh' : 'stale',
                'players_online' => $row['online'],
                'motd' => $row['motd'],
                'icon' => self::icon($row['icon'] ?? null),
            ];
        }
        return ['items' => $items, 'generated_at' => gmdate('c', $now)];
    }

    public static function maxAge(array $snapshot, int $ttl): int
    {
        foreach ($snapshot['items'] as $item) {
            $boundary = $item['freshness'] === 'fresh' ? 90 : 600;
            $ttl = min($ttl, strtotime($item['observed_at']) + $boundary - time());
        }
        return max(0, $ttl);
    }

    /** CLI only. Null means another collector owns this cycle. */
    public static function refresh(callable $probe): ?int
    {
        return Cache::locked('servers-collector', static function () use ($probe) {
            $rows = [];
            foreach (self::snapshot()['items'] as $item) {
                $rows[$item['id']] = [
                    'time' => strtotime($item['observed_at']), 'route' => $item['source_route'],
                    'online' => $item['players_online'], 'motd' => $item['motd'], 'icon' => $item['icon'],
                ];
            }
            $success = 0;
            foreach (self::CATALOG as $server) {
                foreach ($server['routes'] as $route) {
                    try {
                        $result = $probe($route['address']);
                    } catch (\Throwable) {
                        continue;
                    }
                    $rows[$server['id']] = [
                        'time' => time(), 'route' => $route['id'],
                        'online' => $result['players_online'], 'motd' => $result['motd'],
                        'icon' => self::icon($result['icon'] ?? null),
                    ];
                    ++$success;
                    break;
                }
            }
            if ($success > 0) {
                Cache::set(self::KEY, $rows, 601, self::MAX_SNAPSHOT);
            }
            return $success;
        }, true);
    }
}
