<?php
declare(strict_types=1);

namespace WzbcApi;

/**
 * 皮肤站概况（只读）。
 *
 * 数据源与皮肤站后台共用同一个库；本类只做 SELECT，且连接层已把会话设为只读。
 * 「最近活跃玩家」优先按角色更新时间倒序取前 8 名角色，头像是皮肤站的公开头像端点。
 */
final class SkinStats
{
    private const KEY = 'skin-stats:v1';

    private static function read(int $ttl): ?array
    {
        $entry = Cache::readEntry(self::KEY);
        $data = $entry['data'] ?? [];
        foreach (['users', 'players', 'skins', 'capes'] as $key) {
            if (!is_int($data[$key] ?? null) || $data[$key] < 0) {
                return null;
            }
        }
        $recent = $data['recent_players'] ?? null;
        if (!is_array($recent) || !array_is_list($recent) || count($recent) > 8
            || !is_string($data['skin_url'] ?? null) || !is_string($data['queried_at'] ?? null)) {
            return null;
        }
        foreach ($recent as $player) {
            if (!is_string($player['name'] ?? null) || !is_string($player['avatar_url'] ?? null)) {
                return null;
            }
        }
        $at = strtotime($data['queried_at']);
        if ($at === false || gmdate('c', $at) !== $data['queried_at'] || $at > time()) {
            return null;
        }
        $entry['expires'] = min($entry['expires'], $at + $ttl);
        return $entry['expires'] > time() ? $entry : null;
    }

    public static function cachedEntry(int $ttl, ?callable $collect = null): array
    {
        $cached = self::read($ttl);
        if ($cached !== null) {
            return $cached;
        }
        $entry = Cache::locked('skin-stats', static function () use ($ttl, $collect) {
            $cached = self::read($ttl);
            if ($cached !== null) {
                return $cached;
            }
            $data = $collect ? $collect() : self::collect();
            $expires = Cache::set(self::KEY, $data, $ttl);
            return ['data' => $data, 'expires' => min($expires, strtotime($data['queried_at']) + $ttl)];
        }, true);
        return $entry ?? self::read($ttl) ?? throw new \RuntimeException('stats_busy');
    }

    public static function maxAge(array $entry, int $ttl, ?int $now = null): int
    {
        return max(0, min($ttl, $entry['expires'] - ($now ?? time())));
    }

    public static function collect(?\PDO $pdo = null, string $prefix = ''): array
    {
        if ($pdo === null) {
            $pdo = Db::skin();
            $prefix = Db::prefix();
        }
        if (!preg_match('/^[A-Za-z0-9_]*$/D', $prefix)) {
            throw new \InvalidArgumentException('invalid_db_prefix');
        }

        $stats = [
            'users'          => (int) $pdo->query("SELECT COUNT(*) FROM `{$prefix}users` WHERE permission >= 0")->fetchColumn(),
            'players'        => (int) $pdo->query("SELECT COUNT(*) FROM `{$prefix}players`")->fetchColumn(),
            'skins'          => (int) $pdo->query("SELECT COUNT(*) FROM `{$prefix}textures` WHERE type = 'skin'")->fetchColumn(),
            'capes'          => (int) $pdo->query("SELECT COUNT(*) FROM `{$prefix}textures` WHERE type = 'cape'")->fetchColumn(),
            'recent_players' => [],
            'skin_url'       => SKIN_SITE_URL,
            'queried_at'     => gmdate('c'),
        ];

        $rows = $pdo->query(
            "SELECT p.name AS name
               FROM `{$prefix}players` p
               INNER JOIN `{$prefix}users` u ON p.uid = u.id
              WHERE u.permission >= 0 AND p.name <> ''
              ORDER BY COALESCE(p.updated_at, u.last_sign_at, u.updated_at, p.created_at) DESC, p.id DESC
              LIMIT 8"
        )->fetchAll();

        foreach ($rows as $row) {
            $name = (string) ($row['name'] ?? '');
            if ($name === '') {
                continue;
            }
            $stats['recent_players'][] = [
                'name'       => $name,
                'avatar_url' => SKIN_SITE_URL . '/avatar/player/' . rawurlencode($name) . '?size=64&3d',
            ];
        }

        return $stats;
    }
}
