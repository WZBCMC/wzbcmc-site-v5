<?php
declare(strict_types=1);

use WzbcApi\{Cache, Env, Identity, MinecraftPing, RateLimit, Servers, SkinStats};

require __DIR__ . '/../tools/import-invite-codes.php';
foreach (['Servers', 'MinecraftPing', 'SkinStats', 'Db', 'Weather'] as $class) {
    require __DIR__ . "/../api/lib/$class.php";
}
const INVITE_RATE_LIMIT = 5;
const INVITE_RATE_WINDOW = 600;
const INVITE_GLOBAL_LIMIT = 200;
const INVITE_GLOBAL_WINDOW = 3600;

function check(bool $ok, string $case): void
{
    global $count;
    if (!$ok) {
        throw new RuntimeException($case);
    }
    ++$count;
}

function rejects(callable $test, string $case): void
{
    try {
        $test();
    } catch (Exception) {
        check(true, $case);
        return;
    }
    throw new RuntimeException($case);
}

$count = 0;
umask(0077);
define('CACHE_DIR', sys_get_temp_dir() . '/wzbc-' . bin2hex(random_bytes(8)));
mkdir(CACHE_DIR, 0700);
try {
    check(Identity::name(' A B ') === 'AB' && Identity::name([]) === '', 'normalization');
    check(Identity::name(str_repeat('a', 31)) === '' && Identity::name("a\nb") === '', 'no truncation');
    check(Identity::sid('00000000000') === '00000000000' && Identity::sid('0000-0000000') === '', 'sid');
    putenv('WZBC_DB_ENV');
    rejects(fn() => Env::database(), 'missing DB path');
    putenv('WZBC_DB_ENV=' . CACHE_DIR . '/missing');
    rejects(fn() => Env::database(), 'unreadable DB path');
    $config = CACHE_DIR . '/database.fixture';
    putenv('WZBC_DB_ENV=' . $config);
    file_put_contents($config, "DB_HOST=localhost\nDB_PORT=3306\nDB_USERNAME=test\nDB_PASSWORD=fixture\n");
    rejects(fn() => Env::database(), 'incomplete DB configuration');
    file_put_contents($config, "DB_DATABASE=test\n", FILE_APPEND);
    check(Env::database()['DB_DATABASE'] === 'test' && WzbcApi\Db::prefix() === '', 'explicit unprefixed database');

    define('SKIN_SITE_URL', 'https://skin.example.test');
    $skin = new PDO('sqlite::memory:');
    $skin->exec("CREATE TABLE users(id INTEGER PRIMARY KEY, permission INTEGER, last_sign_at TEXT, updated_at TEXT);
        CREATE TABLE players(id INTEGER PRIMARY KEY, uid INTEGER, name TEXT, created_at TEXT, updated_at TEXT);
        CREATE TABLE textures(id INTEGER PRIMARY KEY, uid INTEGER, type TEXT);
        CREATE TABLE invitation_codes(id INTEGER PRIMARY KEY, code TEXT, generated_at TEXT,
            used_by INTEGER, used_at TEXT, description TEXT);
        INSERT INTO users VALUES (1,0,NULL,'2026-01-01'), (2,1,'2026-01-07','2026-01-11'), (3,-1,NULL,'2026-01-12');
        INSERT INTO players VALUES
            (1,1,'old','2026-01-01','2026-01-01'),
            (2,1,'two','2026-01-01','2026-01-02'),
            (3,1,'three','2026-01-01','2026-01-03'),
            (4,1,'four','2026-01-01','2026-01-04'),
            (5,1,'five','2026-01-01','2026-01-05'),
            (6,1,'six','2026-01-01','2026-01-06'),
            (7,2,'migrated','2026-01-01',NULL),
            (8,2,'tie','2026-01-01','2026-01-08'),
            (9,1,'new','2026-01-01','2026-01-08'),
            (10,3,'banned','2026-01-01','2026-01-12'),
            (11,1,'','2026-01-01','2026-01-12');
        INSERT INTO textures VALUES (1,1,'skin'),(2,2,'cape'),(3,1,'skin');
        INSERT INTO invitation_codes(id,code,generated_at,used_by,description) VALUES
            (1,'external','2026-01-01',0,NULL),(2,'empty','2026-01-01',0,''),
            (3,'spent','2026-01-01',1,'used'),(5,'second','2026-01-01',0,'match'),
            (4,'first','2026-01-01',0,'match');
        PRAGMA query_only = ON");
    $stats = SkinStats::collect($skin, '');
    check($stats['users'] === 2 && $stats['players'] === 11, 'eligible users and all players');
    check($stats['skins'] === 2 && $stats['capes'] === 1, 'SkinNexus texture types');
    check(array_column($stats['recent_players'], 'name') ===
        ['new', 'tie', 'migrated', 'six', 'five', 'four', 'three', 'two'], 'eligible recent players and stable ties');
    foreach (['', 'used', 'missing'] as $description) {
        check(WzbcApi\Db::availableCode($skin, $description) === '', 'unavailable codes are indistinguishable');
    }
    check(WzbcApi\Db::availableCode($skin, 'match') === 'first', 'first eligible roster code by id');

    for ($i = 0; $i < 5; ++$i) {
        check(RateLimit::admit('source', 'subject')['ok'], 'admit');
    }
    check(RateLimit::admit('source', 'other')['status'] === 429, 'ip');
    $result = RateLimit::admit('other', 'subject');
    check($result['status'] === 429 && $result['retry_after'] > 0, 'subject');
    $global = CACHE_DIR . '/rl-global.json';
    check(count(json_decode(file_get_contents($global), true)['global']) === 5, 'global quota preserved');
    Cache::replace($global, json_encode(['global' => array_fill(0, 200, time())]));
    check(RateLimit::admit('new', 'new')['status'] === 503, 'global exhausted');
    Cache::replace($global, json_encode(['global' => [time() - 3600]]));
    check(RateLimit::hit('global', 1, 3600)['ok'], 'expired');
    $unchanged = file_get_contents($global);
    touch($global, 1000000000);
    check(!RateLimit::hit('global', 1, 3600)['ok'], 'same rejected window');
    clearstatcache(true, $global);
    check(filemtime($global) === 1000000000 && file_get_contents($global) === $unchanged, 'no replacement on deny');
    Cache::replace($global, str_repeat(' ', 1048577));
    rejects(fn() => RateLimit::hit('global', 1, 3600), 'oversized limiter');
    Cache::replace($global, '{');
    rejects(fn() => RateLimit::hit('global', 1, 3600), 'corrupt limiter fails closed');
    mkdir(CACHE_DIR . '/blocked.lock');
    rejects(fn() => Cache::locked('blocked', fn() => true), 'lock failure');
    rejects(fn() => Cache::replace(CACHE_DIR . '/blocked.lock', 'x'), 'rename failure');
    check(!glob(CACHE_DIR . '/*.tmp'), 'temporary cleanup');
    $now = time();
    $stats = ['skins' => 42, 'players' => 1, 'users' => 1, 'capes' => 0, 'recent_players' => [],
        'skin_url' => 'https://example.invalid', 'queried_at' => gmdate('c', $now)];
    Cache::set('skin-stats:v1', ['skins' => -1], 300);
    $entry = SkinStats::cachedEntry(300, fn() => $stats);
    check(SkinStats::cachedEntry(300)['data'] === $stats, 'warm stats without DB');
    foreach ([0, 1, 299, 300, 301] as $age) {
        check(SkinStats::maxAge($entry, 300, $now + $age) === max(0, 300 - $age), 'remaining TTL');
    }
    Cache::set('skin-stats:v1', ['queried_at' => gmdate('c', $now + 600)] + $stats, 300);
    check(SkinStats::cachedEntry(300, fn() => $stats)['data'] === $stats, 'future stats ignored');
    Cache::set('skin-stats:v1', [], -1);
    Cache::locked('skin-stats', fn() => rejects(fn() => SkinStats::cachedEntry(300), 'busy stats'));

    foreach (['127.0.0.1', '10.0.0.1', '169.254.169.254', '100.64.0.1', '::1', '224.0.0.1'] as $ip) {
        check(!MinecraftPing::isPublicAddress($ip), 'non-public');
    }
    check(MinecraftPing::isPublicAddress('1.1.1.1'), 'public');
    rejects(fn() => (new MinecraftPing())->probe('invalid.test'), 'host allowlist');
    rejects(fn() => MinecraftPing::decodePacket(str_repeat('a', 65537)), 'packet cap');
    rejects(fn() => MinecraftPing::decodePacket("\x00\x05{}"), 'short packet');
    $message = json_encode(['players' => ['online' => 0, 'sample' => ['ignored']], 'description' => "§aA\nB"]);
    $sample = MinecraftPing::decodePacket("\0" . MinecraftPing::varInt(strlen($message)) . $message);
    check($sample === ['players_online' => 0, 'motd' => 'A / B', 'icon' => null], 'safe telemetry');
    check(!Servers::snapshot()['items'], 'cold snapshot');
    Cache::locked('servers-collector', fn() => check(Servers::refresh(fn() => $sample) === null, 'busy collector'));
    $calls = 0;
    Servers::refresh(function () use (&$calls, $sample) {
        if (++$calls === 1) {
            throw new RuntimeException();
        }
        return $sample;
    });
    $items = Servers::snapshot()['items'];
    check(count($items) === 2 && $items[0]['source_route'] === 'line-2', 'route fallback');
    Servers::refresh(fn() => throw new RuntimeException());
    check(Servers::snapshot()['items'] === $items, 'last success retained');
    $at = strtotime($items[0]['observed_at']);
    foreach ([90 => 'fresh', 91 => 'stale', 600 => 'stale'] as $age => $label) {
        check(Servers::snapshot($at + $age)['items'][0]['freshness'] === $label, 'freshness');
    }
    check(!Servers::snapshot($at - 1)['items'] && !Servers::snapshot($at + 605)['items'], 'unknown');
    $spec = json_decode(file_get_contents(__DIR__ . '/../../apps/web/public/openapi.json'), true, 32, JSON_THROW_ON_ERROR);
    $schema = $spec['paths']['/api/v1/servers']['get']['responses'][200]['content']['application/json']['schema'];
    $item = $schema['properties']['items']['items'];
    check(!array_diff($item['required'], array_keys($items[0]))
        && $item['properties']['freshness']['enum'] === ['fresh', 'stale'], 'contract');

    require __DIR__ . '/snapshots.php';

    $file = CACHE_DIR . '/roster.csv';
    file_put_contents($file, "name,sid\nB,00000000002\nA,00000000001\n");
    $rows = readRoster($file);
    check($rows === ['A00000000001', 'B00000000002'], 'canonical order');
    file_put_contents($file, "name,sid\nA,00000000001\nB,00000000001\n");
    rejects(fn() => readRoster($file), 'duplicate id');
    foreach (['legacy', 'sid4'] as $scheme) {
        rejects(fn() => importOptions(['cli', '--csv', 'x', '--env', 'x', '--scheme', $scheme]), 'weak scheme');
    }
    rejects(fn() => importOptions(['cli', '--csv', 'x', '--env', 'x', '--commit']), 'bare commit');
    require __DIR__ . '/import-fixture.php';
    testPreflight();
    $pdo = fixtureDb();
    $digest = RateLimit::digest('test', json_encode($rows));
    check(importBatch($pdo, '', $rows, $digest, false) === 2
        && !$pdo->query('SELECT count(*) FROM invitation_codes')->fetchColumn(), 'dry run');
    check(importBatch($pdo, '', $rows, $digest, true) === 2, 'insert');
    check((bool) preg_match('/^[a-f0-9]{32}$/D', $pdo->query('SELECT code FROM invitation_codes')->fetchColumn()), 'random format');
    check(importBatch($pdo, '', $rows, $digest, true) === 0, 'replay');
    $code = WzbcApi\Db::availableCode($pdo, $rows[0]);
    check($code !== '' && WzbcApi\Db::availableCode($pdo, $rows[0]) === $code, 'lookup does not consume');
    $pdo->exec('UPDATE invitation_codes SET used_by = 1');
    check(WzbcApi\Db::availableCode($pdo, $rows[0]) === ''
        && WzbcApi\Db::availableCode($pdo, 'missing') === '', 'used and absent indistinguishable');
    check(importBatch($pdo, '', $rows, str_repeat('f', 32), true) === 0, 'used code not reissued');
    rejects(fn() => importBatch($pdo, '', ['Changed00000000001'], str_repeat('1', 32), true), 'changed name');
    check(reconcileBatch($pdo, '', [...$rows, 'missing']) === ['missing' => 1, 'used' => 2, 'unused' => 0, 'duplicate' => 0], 'aggregate reconciliation');
    $pendingFile = CACHE_DIR . '/unknown.batch';
    foreach (['pending', '', 'invalid'] as $state) {
        Cache::replace($pendingFile, $state);
        rejects(fn() => importBatch($pdo, '', $rows, str_repeat('9', 32), true), 'unknown state across batches');
    }
    unlink($pendingFile);
    $pdo->exec("CREATE TRIGGER abort_test BEFORE INSERT ON invitation_codes WHEN NEW.description='reject' BEGIN SELECT RAISE(ABORT, 'test'); END");
    rejects(fn() => importBatch($pdo, '', ['new', 'reject'], str_repeat('a', 32), true), 'failed batch');
    check((int) $pdo->query('SELECT COUNT(*) FROM invitation_codes')->fetchColumn() === 2, 'transaction rollback');
    $pdo->failRollback = true;
    $pdo->sqliteCreateFunction('RELEASE_LOCK', fn() => throw new PDOException('unlock'), 1);
    try {
        importBatch($pdo, '', ['reject'], str_repeat('b', 32), true);
        throw new RuntimeException('expected original transaction failure');
    } catch (PDOException $exception) {
        check(str_contains($exception->getMessage(), 'test'), 'unlock does not mask primary failure');
    }
    rejects(fn() => importBatch($pdo, '', $rows, str_repeat('f', 32), true), 'standalone unlock failure');
    $pdo = fixtureDb();
    $pdo->sqliteCreateFunction('RELEASE_LOCK', fn() => 0, 1);
    try {
        importBatch($pdo, '', $rows, str_repeat('d', 32), true);
        throw new RuntimeException('expected unlock failure');
    } catch (RuntimeException $error) {
        check($error->getMessage() === 'committed_unlock_failed', 'committed with unlock failure');
    }
    $pdo = fixtureDb();
    $pdo->loseCommit = true;
    $unknown = str_repeat('c', 32);
    rejects(fn() => importBatch($pdo, '', $rows, $unknown, true), 'commit unknown');
    check(file_get_contents(CACHE_DIR . '/' . $unknown . '.batch') === 'pending', 'pending survives');
    rejects(fn() => importBatch($pdo, '', $rows, $unknown, true), 'pending replay');
    echo "backend checks passed: $count\n";
} finally {
    foreach (glob(CACHE_DIR . '/*') as $path) {
        is_dir($path) ? rmdir($path) : unlink($path);
    }
    rmdir(CACHE_DIR);
}
