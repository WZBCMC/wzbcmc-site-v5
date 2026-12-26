<?php
declare(strict_types=1);

namespace WzbcApi;

/** 解析独立数据库配置，按首个等号切分，保留值中的等号。 */
final class Env
{
    public static function database(): array
    {
        static $settings;
        if ($settings !== null) {
            return $settings;
        }
        $path = getenv('WZBC_DB_ENV');
        if ($path === false || trim($path) === '') {
            throw new \RuntimeException('missing_db_env');
        }
        return $settings = self::databaseFile($path);
    }

    public static function databaseFile(string $path): array
    {
        $env = self::requireKeys(self::load($path),
            ['DB_HOST', 'DB_PORT', 'DB_DATABASE', 'DB_USERNAME', 'DB_PASSWORD']);
        if (!preg_match('/^[A-Za-z0-9_]*$/D', $env['DB_PREFIX'] ?? '')
            || !ctype_digit($env['DB_PORT']) || (int) $env['DB_PORT'] < 1 || (int) $env['DB_PORT'] > 65535) {
            throw new \RuntimeException('invalid_db_config');
        }
        return $env;
    }

    /** @return array<string, string> */
    public static function load(string $path): array
    {
        if (!is_file($path) || !is_readable($path)) {
            throw new \RuntimeException('env file not readable: ' . $path);
        }

        $out = [];
        foreach (file($path, FILE_IGNORE_NEW_LINES) ?: [] as $line) {
            $line = trim($line);
            if ($line === '' || $line[0] === '#' || !str_contains($line, '=')) {
                continue;
            }

            [$key, $value] = explode('=', $line, 2);
            $key = trim($key);
            if (!preg_match('/^[A-Za-z_][A-Za-z0-9_]*$/', $key)) {
                continue;
            }

            $value = trim($value);
            $length = strlen($value);
            if ($length >= 2) {
                $first = $value[0];
                $last = $value[$length - 1];
                if (($first === '"' && $last === '"') || ($first === "'" && $last === "'")) {
                    $value = substr($value, 1, -1);
                }
            }

            $out[$key] = $value;
        }

        return $out;
    }

    /**
     * 取出必需键；缺失即抛错，避免静默降级到错误的默认值。
     *
     * @param  array<string, string> $env
     * @param  list<string>          $keys
     * @return array<string, string>
     */
    public static function requireKeys(array $env, array $keys): array
    {
        $missing = [];
        foreach ($keys as $key) {
            if (!isset($env[$key]) || $env[$key] === '') {
                $missing[] = $key;
            }
        }
        if ($missing) {
            throw new \RuntimeException('missing keys in env: ' . implode(',', $missing));
        }

        return $env;
    }
}
