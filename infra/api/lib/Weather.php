<?php
declare(strict_types=1);

namespace WzbcApi;

use DateTimeImmutable;
use DateTimeZone;
use RuntimeException;

final class Weather
{
    private const KEY = 'weather:ouhai:v1';
    private const ZONE = 'Asia/Shanghai';
    private const FRESH = 1200;
    private const MAX_AGE = 7200;
    private const WET = [51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 97, 99];

    private static function local(int $epoch): DateTimeImmutable
    {
        return (new DateTimeImmutable('@' . $epoch))->setTimezone(new DateTimeZone(self::ZONE));
    }

    private static function timestamp(mixed $value): int
    {
        if (!is_string($value) || strlen($value) !== 16) {
            throw new RuntimeException('weather_time');
        }
        $date = DateTimeImmutable::createFromFormat('!Y-m-d\TH:i', $value, new DateTimeZone(self::ZONE));
        if (!$date || $date->format('Y-m-d\TH:i') !== $value) {
            throw new RuntimeException('weather_time');
        }
        return $date->getTimestamp();
    }

    private static function valid(?array $row, int $now): bool
    {
        $temp = $row['temp'] ?? null;
        $code = $row['code'] ?? null;
        return is_int($row['time'] ?? null) && $row['time'] <= $now && $now - $row['time'] <= self::MAX_AGE
            && (is_float($temp) || is_int($temp)) && is_finite($temp) && $temp >= -90 && $temp <= 65
            && (in_array($code, [0, 1, 2, 3, 45, 48], true) || in_array($code, self::WET, true))
            && is_int($row['sunrise'] ?? null) && is_int($row['sunset'] ?? null)
            && $row['sunset'] - $row['sunrise'] >= 8 * 3600 && $row['sunset'] - $row['sunrise'] <= 16 * 3600
            && self::local($row['sunrise'])->format('Y-m-d') === self::local($row['time'])->format('Y-m-d')
            && self::local($row['sunset'])->format('Y-m-d') === self::local($row['time'])->format('Y-m-d');
    }

    /** CLI only. Fetcher is injected for offline tests and never loaded by the web entry point. */
    public static function refresh(callable $fetch, ?int $now = null): ?bool
    {
        return Cache::locked('weather-collector', static function () use ($fetch, $now) {
            $raw = $fetch();
            $now ??= time();
            if (!is_string($raw) || strlen($raw) > 65536) {
                throw new RuntimeException('weather_size');
            }
            $data = json_decode($raw, true, 16, JSON_THROW_ON_ERROR);
            if (($data['timezone'] ?? null) !== self::ZONE || ($data['utc_offset_seconds'] ?? null) !== 28800
                || ($data['current_units']['temperature_2m'] ?? null) !== '°C'
                || ($data['current_units']['weather_code'] ?? null) !== 'wmo code'
                || ($data['current_units']['time'] ?? null) !== 'iso8601') {
                throw new RuntimeException('weather_units');
            }
            foreach (['time', 'sunrise', 'sunset'] as $part) {
                $values = $data['daily'][$part] ?? null;
                if (($data['daily_units'][$part] ?? null) !== 'iso8601'
                    || !is_array($values) || !array_is_list($values) || count($values) !== 1) {
                    throw new RuntimeException('weather_daily');
                }
            }
            $row = [
                'time' => self::timestamp($data['current']['time'] ?? null),
                'temp' => $data['current']['temperature_2m'] ?? null,
                'code' => $data['current']['weather_code'] ?? null,
                'sunrise' => self::timestamp($data['daily']['sunrise'][0] ?? null),
                'sunset' => self::timestamp($data['daily']['sunset'][0] ?? null),
            ];
            $old = Cache::get(self::KEY);
            if (self::valid($old, $now) && $row['time'] < $old['time']) {
                throw new RuntimeException('older_observation');
            }
            if (!self::valid($row, $now) || $data['daily']['time'][0] !== self::local($row['time'])->format('Y-m-d')) {
                throw new RuntimeException('weather_observation');
            }
            Cache::set(self::KEY, $row, self::MAX_AGE + 1 - ($now - $row['time']));
            return true;
        }, true);
    }

    public static function snapshot(?int $now = null): array
    {
        return self::response($now)['data'];
    }

    public static function response(?int $now = null): array
    {
        $now ??= time();
        $local = self::local($now);
        try {
            $entry = Cache::readEntry(self::KEY);
            $row = $entry['data'] ?? null;
            if (!self::valid($row, $now)) {
                $row = null;
            }
        } catch (\Throwable) {
            $row = null;
        }
        $rise = $row['sunrise'] ?? $local->setTime(6, 0)->getTimestamp();
        $set = $row['sunset'] ?? $local->setTime(18, 0)->getTimestamp();
        $day = $now >= $rise && $now < $set;
        $state = match (true) {
            in_array($row['code'] ?? null, self::WET, true) => 'rain',
            abs($now - $set) <= 1800 => 'dusk',
            $day => 'day',
            default => 'night',
        };
        $ttl = 60;
        $boundaries = [$rise, $set - 1800, $set, $set + 1801];
        if ($row) {
            $boundaries[] = $entry['expires'];
            $boundaries[] = $row['time'] + self::FRESH + 1;
            $boundaries[] = $row['time'] + self::MAX_AGE + 1;
        }
        foreach ($boundaries as $boundary) {
            if ($boundary > $now) {
                $ttl = min($ttl, $boundary - $now);
            }
        }
        $data = [
            'state' => $state,
            'is_day' => $day,
            'temperature_c' => $row['temp'] ?? null,
            'weather_code' => $row['code'] ?? null,
            'location' => '温州·瓯海',
            'observed_at' => $row ? self::local($row['time'])->format('c') : null,
            'stale' => !$row || $now - $row['time'] > self::FRESH,
            'source' => $row ? 'open-meteo' : 'clock-fallback',
            'attribution' => ['name' => 'Open-Meteo', 'license' => 'CC BY 4.0', 'url' => 'https://open-meteo.com/'],
        ];
        return ['data' => $data, 'max_age' => $ttl];
    }
}
