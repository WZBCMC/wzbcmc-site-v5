<?php
declare(strict_types=1);

namespace WzbcApi;

final class Db
{
    private static ?\PDO $pdo = null;

    public static function skin(): \PDO
    {
        if (self::$pdo instanceof \PDO) {
            return self::$pdo;
        }

        $env = Env::database();

        $dsn = sprintf(
            'mysql:host=%s;port=%s;dbname=%s;charset=utf8mb4',
            $env['DB_HOST'],
            $env['DB_PORT'],
            $env['DB_DATABASE']
        );

        $pdo = new \PDO($dsn, $env['DB_USERNAME'], $env['DB_PASSWORD'], [
            \PDO::ATTR_ERRMODE          => \PDO::ERRMODE_EXCEPTION,
            \PDO::ATTR_DEFAULT_FETCH_MODE => \PDO::FETCH_ASSOC,
            \PDO::ATTR_EMULATE_PREPARES => false,
            \PDO::ATTR_TIMEOUT          => 5,
        ]);

        // 只读兜底：本 API 没有写入需求，任何误加的写语句都会直接失败。
        $pdo->exec('SET SESSION TRANSACTION READ ONLY');

        self::$pdo = $pdo;

        return $pdo;
    }

    public static function availableCode(\PDO $pdo, string $description): string
    {
        $table = '`' . self::prefix() . 'invitation_codes`';
        $stmt = $pdo->prepare("SELECT code FROM {$table} WHERE description = ? AND description <> '' AND used_by = 0 ORDER BY id ASC LIMIT 1");
        $stmt->execute([$description]);
        return (string) $stmt->fetchColumn();
    }

    public static function prefix(): string
    {
        return Env::database()['DB_PREFIX'] ?? '';
    }
}
