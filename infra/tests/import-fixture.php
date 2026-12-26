<?php
declare(strict_types=1);

// Exercise the real metadata queries against synthetic tables. No external driver or credentials.
final class FixtureDb extends PDO
{
    public string $mode = 'STRICT_TRANS_TABLES';
    public bool $loseCommit = false;
    public bool $failRollback = false;

    public function query(string $query, ?int $fetchMode = null, mixed ...$args): PDOStatement|false
    {
        if ($query === 'SELECT @@SESSION.sql_mode') {
            return parent::query('SELECT ' . $this->quote($this->mode));
        }
        return parent::query($query, $fetchMode, ...$args);
    }

    public function commit(): bool
    {
        $ok = parent::commit();
        if ($this->loseCommit) {
            throw new PDOException('commit reply lost');
        }
        return $ok;
    }

    public function rollBack(): bool
    {
        $ok = parent::rollBack();
        if ($this->failRollback) {
            throw new PDOException('rollback reply lost');
        }
        return $ok;
    }
}

function fixtureDb(): FixtureDb
{
    $pdo = new FixtureDb('sqlite::memory:');
    $pdo->sqliteCreateFunction('DATABASE', fn() => 'fixture', 0);
    $pdo->sqliteCreateFunction('GET_LOCK', fn() => 1, 2);
    $pdo->sqliteCreateFunction('RELEASE_LOCK', fn() => 1, 1);
    $pdo->sqliteCreateFunction('NOW', fn() => time(), 0);
    $pdo->exec("CREATE TABLE invitation_codes(id INTEGER PRIMARY KEY, code TEXT UNIQUE, generated_at INTEGER, used_by INTEGER, description TEXT);
        ATTACH DATABASE ':memory:' AS information_schema;
        CREATE TABLE information_schema.TABLES(TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE, ENGINE);
        INSERT INTO information_schema.TABLES VALUES ('fixture','invitation_codes','BASE TABLE','InnoDB');
        CREATE TABLE information_schema.COLUMNS(TABLE_SCHEMA DEFAULT 'fixture', TABLE_NAME DEFAULT 'invitation_codes',
          COLUMN_NAME, DATA_TYPE, CHARACTER_MAXIMUM_LENGTH, CHARACTER_SET_NAME, IS_NULLABLE DEFAULT 'NO',
          COLUMN_DEFAULT, EXTRA DEFAULT '');
        INSERT INTO information_schema.COLUMNS(COLUMN_NAME, DATA_TYPE, CHARACTER_MAXIMUM_LENGTH, CHARACTER_SET_NAME)
          VALUES ('code','varchar',32,'ascii'), ('description','text',65535,'utf8mb4'),
          ('used_by','int',NULL,NULL), ('generated_at','timestamp',NULL,NULL);
        CREATE TABLE information_schema.STATISTICS(TABLE_SCHEMA, TABLE_NAME, INDEX_NAME, NON_UNIQUE, COLUMN_NAME, SUB_PART);
        INSERT INTO information_schema.STATISTICS VALUES ('fixture','invitation_codes','unique_code',0,'code',NULL)");
    return $pdo;
}

function testPreflight(): void
{
    check(importOptions(['cli', '--preflight', '--env', 'fixture'])['--preflight'], 'read-only preflight');
    rejects(fn() => importOptions(['cli', '--env', 'fixture', '--preflight', '--commit', str_repeat('a', 32)]), 'mixed flags');
    $pdo = fixtureDb();
    InvitePreflight::inspect($pdo, '');
    $pdo->mode = 'NO_ENGINE_SUBSTITUTION';
    rejects(fn() => InvitePreflight::inspect($pdo, ''), 'strict mode required');
    foreach ([
        "UPDATE information_schema.TABLES SET ENGINE='MyISAM'",
        "UPDATE information_schema.TABLES SET TABLE_TYPE='VIEW'",
        "UPDATE information_schema.COLUMNS SET CHARACTER_MAXIMUM_LENGTH=31 WHERE COLUMN_NAME='code'",
        "UPDATE information_schema.COLUMNS SET CHARACTER_SET_NAME='latin1' WHERE COLUMN_NAME='description'",
        "UPDATE information_schema.COLUMNS SET DATA_TYPE='text' WHERE COLUMN_NAME='used_by'",
        "DELETE FROM information_schema.COLUMNS WHERE COLUMN_NAME='generated_at'",
        "INSERT INTO information_schema.COLUMNS(COLUMN_NAME) VALUES ('unexpected')",
        'DELETE FROM information_schema.STATISTICS',
        'UPDATE information_schema.STATISTICS SET NON_UNIQUE=1',
        'UPDATE information_schema.STATISTICS SET SUB_PART=10',
        "INSERT INTO information_schema.STATISTICS VALUES ('fixture','invitation_codes','unique_code',0,'description',NULL)",
    ] as $change) {
        $pdo = fixtureDb();
        $pdo->exec($change);
        foreach ([false, true] as $commit) {
            rejects(fn() => importBatch($pdo, '', ['synthetic'], str_repeat('e', 32), $commit), 'unsafe metadata');
            check(!$pdo->inTransaction() && !$pdo->query('SELECT count(*) FROM invitation_codes')->fetchColumn(), 'zero writes');
        }
    }
}
