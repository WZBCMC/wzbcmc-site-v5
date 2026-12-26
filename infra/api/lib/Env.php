<?php
declare(strict_types=1);

namespace WzbcApi;

/**
 * 容错解析 Laravel 风格的 .env。
 *
 * 刻意不用 parse_ini_file()：宝塔皮肤的 .env 里存在 APP_KEY=base64:xxx= 这类值，
 * 会让 ini 解析器直接抛语法错误（已实测）。这里的解析规则与皮肤站自己的
 * public/code/index.php 保持一致：按第一个 = 切分、去引号、跳过注释与非法键名。
 */
final class Env
{
    public static function database(): array
    {
        static $settings;
        if ($settings !== null) {
            return $settings;
        }
        $path = getenv('WZBC_DB_ENV');
        // A broken explicit configuration must never escalate to the legacy account.
        return $settings = self::databaseFile($path === false ? SKIN_ENV_PATH : $path);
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
