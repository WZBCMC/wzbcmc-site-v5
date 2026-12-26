#!/usr/bin/env php
<?php
declare(strict_types=1);

use WzbcApi\Cache;
use WzbcApi\Env;
use WzbcApi\Identity;
use WzbcApi\RateLimit;

require_once __DIR__ . '/../api/lib/Env.php';
require_once __DIR__ . '/../api/lib/Identity.php';
require_once __DIR__ . '/../api/lib/Cache.php';
require_once __DIR__ . '/../api/lib/RateLimit.php';

require_once __DIR__ . '/InvitePreflight.php';

function importOptions(array $args): array
{
    $options = [];
    for ($i = 1; $i < count($args); ++$i) {
        $option = $args[$i];
        if (in_array($option, ['--preflight', '--reconcile'], true) && !isset($options[$option])) {
            $options[$option] = true;
            continue;
        }
        $value = $args[++$i] ?? '';
        if (!in_array($option, ['--csv', '--env', '--commit', '--scheme'], true)
            || isset($options[$option]) || $value === '' || str_starts_with($value, '--')) {
            throw new InvalidArgumentException();
        }
        $options[$option] = $value;
    }
    if (isset($options['--preflight'])) {
        if (count($options) !== 2 || !isset($options['--env'])) {
            throw new InvalidArgumentException();
        }
        return $options;
    }
    if ((isset($options['--reconcile']) && count($options) !== 3) || !isset($options['--csv'], $options['--env']) || ($options['--scheme'] ?? 'random') !== 'random'
        || (isset($options['--commit']) && !preg_match('/^[a-f0-9]{32}$/D', $options['--commit']))) {
        throw new InvalidArgumentException();
    }
    return $options;
}

function readRoster(string $file): array
{
    $fp = fopen($file, 'rb');
    if (!$fp) {
        throw new InvalidArgumentException();
    }
    try {
        $header = fgetcsv($fp, 0, ',', '"', '');
        if (!$header) {
            throw new InvalidArgumentException();
        }
        $header[0] = preg_replace('/^\xEF\xBB\xBF/', '', (string) $header[0]);
        $header = array_map('trim', $header);
        $names = array_keys(array_intersect($header, ['姓名', '名字', 'name']));
        $ids = array_keys(array_intersect($header, ['学号', 'student_id', 'studentId', 'sid']));
        if (count($names) !== 1 || count($ids) !== 1) {
            throw new InvalidArgumentException();
        }
        $rows = [];
        while (($line = fgetcsv($fp, 0, ',', '"', '')) !== false) {
            if ($line === [null]) {
                continue;
            }
            $name = Identity::name($line[$names[0]] ?? null);
            $id = Identity::sid($line[$ids[0]] ?? null);
            if ($name === '' || $id === '' || isset($rows[$id]) || count($line) !== count($header)) {
                throw new InvalidArgumentException();
            }
            $rows[$id] = $name . $id;
        }
        if (!$rows || !feof($fp)) {
            throw new InvalidArgumentException();
        }
        ksort($rows, SORT_STRING);
        return array_values($rows);
    } finally {
        fclose($fp);
    }
}

/** Read-only counts are evidence for manual review, never authority to change a marker. */
function reconcileBatch(PDO $pdo, string $prefix, array $rows): array
{
    $table = '`' . InvitePreflight::table($prefix) . '`';
    InvitePreflight::inspect($pdo, $prefix);
    $stmt = $pdo->prepare("SELECT COUNT(*), SUM(used_by <> 0) FROM {$table} WHERE description = ?");
    $totals = ['missing' => 0, 'used' => 0, 'unused' => 0, 'duplicate' => 0];
    foreach ($rows as $row) {
        $stmt->execute([$row]);
        [$count, $used] = $stmt->fetch(PDO::FETCH_NUM);
        $result = match ((int) $count) {
            0 => 'missing',
            1 => (int) $used ? 'used' : 'unused',
            default => 'duplicate',
        };
        ++$totals[$result];
    }
    return $totals;
}

function importBatch(PDO $pdo, string $prefix, array $rows, string $digest, bool $commit): int
{
    if (!preg_match('/^[a-f0-9]{32}$/D', $digest)) {
        throw new InvalidArgumentException();
    }
    $table = '`' . InvitePreflight::table($prefix) . '`';
    if ((int) $pdo->query("SELECT GET_LOCK('wzbc-invite-import-v1', 0)")->fetchColumn() !== 1) {
        throw new RuntimeException('busy');
    }
    $failed = false;
    $committed = false;
    $pending = false;
    try {
        $pdo->beginTransaction();
        $pdo->query("SELECT 1 FROM {$table} LIMIT 0")->closeCursor();
        InvitePreflight::inspect($pdo, $prefix);
        // One private state directory per target. Fail closed even for a changed CSV.
        $dir = Cache::dir();
        $marker = $dir . '/' . $digest . '.batch';
        foreach (new DirectoryIterator($dir) as $file) {
            if (!str_ends_with($file->getFilename(), '.batch')) {
                continue;
            }
            if ($file->isLink() || !$file->isFile() || @file_get_contents($file->getPathname(), false, null, 0, 5) !== 'done') {
                throw new RuntimeException('reconcile');
            }
        }
        if (file_exists($marker)) {
            $pdo->rollBack();
            return 0;
        }
        // Includes used codes. Other issuers must honor the same named lock.
        $check = $pdo->prepare("SELECT 1 FROM {$table} WHERE description = ? LIMIT 1");
        $sameId = $pdo->prepare("SELECT 1 FROM {$table} WHERE description LIKE ? LIMIT 1");
        $insert = $commit ? $pdo->prepare(
            "INSERT INTO {$table} (code, generated_at, used_by, description) VALUES (?, NOW(), 0, ?)"
        ) : null;
        $count = 0;
        foreach ($rows as $description) {
            $check->execute([$description]);
            if ($check->fetchColumn() !== false) {
                continue;
            }
            $sid = substr($description, -11);
            if (Identity::sid($sid) !== '') {
                $sameId->execute(['%' . $sid]);
                if ($sameId->fetchColumn() !== false) {
                    throw new RuntimeException('identity_conflict');
                }
            }
            ++$count;
            $insert?->execute([bin2hex(random_bytes(16)), $description]);
        }
        if ($commit) {
            // An interrupted COMMIT must not be blindly retried.
            Cache::replace($marker, 'pending', true);
            $pending = true;
            if (!$pdo->commit()) {
                throw new RuntimeException('commit_unconfirmed');
            }
            $committed = true;
            Cache::replace($marker, 'done', true);
            $pending = false;
        } else {
            $pdo->rollBack();
        }
        return $count;
    } catch (Throwable $error) {
        $failed = true;
        try {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
        } catch (Throwable) {
            // Preserve the original failure, including an uncertain COMMIT.
        }
        if ($pending) {
            // Keep the original exception and the durable marker for reconciliation.
            fwrite(STDERR, $committed ? "committed_marker_pending\n" : "commit_unknown\n");
        }
        throw $error;
    } finally {
        try {
            if ((int) $pdo->query("SELECT RELEASE_LOCK('wzbc-invite-import-v1')")->fetchColumn() !== 1) {
                throw new RuntimeException('unlock_failed');
            }
        } catch (Throwable $unlockError) {
            if (!$failed) {
                throw new RuntimeException($committed ? 'committed_unlock_failed' : 'unlock_failed', 0, $unlockError);
            }
        }
    }
}

if (PHP_SAPI !== 'cli' || realpath($_SERVER['SCRIPT_FILENAME']) !== __FILE__) {
    return;
}
umask(0077);
ini_set('display_errors', '0');
ini_set('log_errors', '0');
try {
    $options = importOptions($argv);
    define('CACHE_DIR', getenv('WZBC_IMPORT_STATE') ?: '/www/deploy/wzbcmc-import');
    $db = Env::databaseFile($options['--env']);
    $prefix = $db['DB_PREFIX'] ?? '';
    $dsn = sprintf('mysql:host=%s;port=%s;dbname=%s;charset=utf8mb4',
        $db['DB_HOST'], $db['DB_PORT'], $db['DB_DATABASE']);
    if (!isset($options['--preflight'])) {
        $rows = readRoster($options['--csv']);
    }
    $pdo = new PDO($dsn, $db['DB_USERNAME'], $db['DB_PASSWORD'], [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_EMULATE_PREPARES => false,
    ]);
    if (isset($options['--preflight'])) {
        InvitePreflight::inspect($pdo, $prefix);
        echo "preflight=ok\n";
        exit(0);
    }
    if (isset($options['--reconcile'])) {
        echo json_encode(reconcileBatch($pdo, $prefix, $rows), JSON_THROW_ON_ERROR) . "\n";
        exit(0);
    }
    $digest = RateLimit::digest('batch-v1', json_encode([$dsn, $prefix, $rows], JSON_THROW_ON_ERROR));
    $commit = isset($options['--commit']);
    if ($commit && !hash_equals($digest, $options['--commit'])) {
        throw new InvalidArgumentException();
    }
    $count = importBatch($pdo, $prefix, $rows, $digest, $commit);
    echo ($commit ? 'inserted' : 'planned') . "=$count batch=$digest\n";
} catch (InvalidArgumentException) {
    fwrite(STDERR, "Check CSV, duplicate IDs and arguments: --env FILE (--preflight | --csv FILE [--commit DIGEST | --reconcile])\n");
    exit(2);
} catch (Throwable $error) {
    $allowed = ['strict_mode', 'table_engine', 'extra_required_column', 'column_spec', 'missing_column',
        'code_unique_index', 'identity_conflict', 'busy', 'reconcile', 'committed_unlock_failed', 'unlock_failed'];
    $tag = in_array($error->getMessage(), $allowed, true) ? $error->getMessage() : 'import_failed';
    fwrite(STDERR, "$tag. Reconcile pending batches before retrying.\n");
    exit(1);
}
