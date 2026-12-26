<?php
declare(strict_types=1);

namespace WzbcApi;

final class Identity
{
    public static function name(mixed $value): string
    {
        if (!is_string($value) || preg_match('/[\x00-\x1f\x7f]/u', $value) !== 0) {
            return '';
        }
        $name = preg_replace('/\s+/u', '', $value) ?? '';
        return mb_strlen($name, 'UTF-8') <= 30 ? $name : '';
    }

    public static function sid(mixed $value): string
    {
        return is_string($value) && preg_match('/^[0-9]{11}$/D', trim($value, ' ')) ? trim($value, ' ') : '';
    }
}
