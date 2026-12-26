<?php
declare(strict_types=1);

final class InvitePreflight
{
    public static function table(string $prefix): string
    {
        if (!preg_match('/^[A-Za-z0-9_]{0,48}$/D', $prefix)) {
            throw new InvalidArgumentException();
        }
        return $prefix . 'invitation_codes';
    }

    /** Run again while holding the metadata lock acquired by the first transactional SELECT. */
    public static function inspect(PDO $pdo, string $prefix): void
    {
        $table = self::table($prefix);
        $mode = $pdo->query('SELECT @@SESSION.sql_mode')->fetchColumn();
        if (!is_string($mode) || !array_intersect(explode(',', strtoupper($mode)), ['STRICT_ALL_TABLES', 'STRICT_TRANS_TABLES'])) {
            throw new RuntimeException('strict_mode');
        }
        $fetch = static function (string $fields, string $view) use ($pdo, $table): array {
            $stmt = $pdo->prepare("SELECT {$fields} FROM information_schema.{$view}
                WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?");
            $stmt->execute([$table]);
            return $stmt->fetchAll(PDO::FETCH_ASSOC);
        };
        $meta = $fetch('TABLE_NAME, TABLE_TYPE, ENGINE', 'TABLES');
        if (count($meta) !== 1 || $meta[0]['TABLE_NAME'] !== $table
            || $meta[0]['TABLE_TYPE'] !== 'BASE TABLE' || strcasecmp((string) $meta[0]['ENGINE'], 'InnoDB') !== 0) {
            throw new RuntimeException('table_engine');
        }
        $columns = $fetch('COLUMN_NAME, DATA_TYPE, CHARACTER_MAXIMUM_LENGTH, CHARACTER_SET_NAME,
            IS_NULLABLE, COLUMN_DEFAULT, EXTRA', 'COLUMNS');
        $required = ['code', 'description', 'generated_at', 'used_by'];
        foreach ($columns as $column) {
            $name = $column['COLUMN_NAME'];
            $extra = strtolower($column['EXTRA']);
            if (!in_array($name, $required, true)) {
                if ($column['IS_NULLABLE'] === 'NO' && $column['COLUMN_DEFAULT'] === null
                    && !str_contains($extra, 'auto_increment') && !str_contains($extra, ' generated')) {
                    throw new RuntimeException('extra_required_column');
                }
                continue;
            }
            $type = strtolower($column['DATA_TYPE']);
            $length = (int) $column['CHARACTER_MAXIMUM_LENGTH'];
            $ok = match ($name) {
                'code' => in_array($type, ['char', 'varchar'], true) && $length >= 32,
                'description' => in_array($type, ['char', 'varchar', 'text', 'mediumtext', 'longtext'], true)
                    && $length >= 41 && $column['CHARACTER_SET_NAME'] === 'utf8mb4',
                'generated_at' => in_array($type, ['datetime', 'timestamp'], true),
                'used_by' => in_array($type, ['tinyint', 'smallint', 'mediumint', 'int', 'bigint'], true),
            };
            if (!$ok || str_contains($extra, ' generated') || str_contains($extra, 'auto_increment')) {
                throw new RuntimeException('column_spec');
            }
            $required = array_diff($required, [$name]);
        }
        if ($required) {
            throw new RuntimeException('missing_column');
        }

        $indexes = [];
        foreach ($fetch('INDEX_NAME, NON_UNIQUE, COLUMN_NAME, SUB_PART', 'STATISTICS') as $part) {
            $indexes[$part['INDEX_NAME']][] = $part;
        }
        foreach ($indexes as $parts) {
            if (count($parts) === 1 && (string) $parts[0]['NON_UNIQUE'] === '0'
                && $parts[0]['COLUMN_NAME'] === 'code' && $parts[0]['SUB_PART'] === null) {
                return;
            }
        }
        throw new RuntimeException('code_unique_index');
    }
}
