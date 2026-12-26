<?php
declare(strict_types=1);

if (realpath($_SERVER['SCRIPT_FILENAME']) === __FILE__ && !defined('CACHE_DIR')) {
    require __DIR__ . '/backend.php';
    return;
}

// Included by backend.php with an isolated cache and the public OpenAPI contract.
use WzbcApi\{Cache, MinecraftPing, Servers, Weather};

$pngChunk = static function (string $type, string $content): string
{
    return pack('N', strlen($content)) . $type . $content . hash('crc32b', $type . $content, true);
};

$prefix = 'data:image/png;base64,';
$head = "\x89PNG\r\n\x1a\n" . $pngChunk('IHDR', pack('NNCCCCC', 1, 1, 8, 2, 0, 0, 0));
$tail = $pngChunk('IDAT', gzcompress("\0\xff\0\0")) . $pngChunk('IEND', '');
$png = $head . $pngChunk('tEXt', 'key' . "\0" . str_repeat('x', 32768 - strlen($head . $tail) - 16)) . $tail;
$icon = $prefix . base64_encode($png);
check(strlen($png) === 32768 && Servers::icon($icon) === $icon, 'max icon');
foreach ([null, [], 77, 'data:image/svg+xml;base64,PHN2Zy8+', 'data:text/html;base64,WA==',
    $prefix . base64_encode('<html>'), $prefix . '%%%=', $icon . "\n", $prefix . base64_encode($png . 'x'),
    $prefix . base64_encode(substr($png, 0, -1)), $prefix . base64_encode($head . 'not a PNG'),
    $prefix . base64_encode(substr_replace($png, 'z', 150, 1))] as $bad) {
    check(Servers::icon($bad) === null, 'invalid icon');
}
foreach ([pack('NNCCCCC', 257, 1, 8, 2, 0, 0, 0), pack('NNCCCCC', 1, 1, 4, 2, 0, 0, 0)] as $ihdr) {
    $invalid = substr($head, 0, 8) . $pngChunk('IHDR', $ihdr) . $tail;
    check(Servers::icon($prefix . base64_encode($invalid)) === null, 'invalid IHDR');
}
$packet = json_encode(['players' => ['online' => 7], 'description' => [
    'text' => "§aHello\r\n", 'extra' => [['text' => 'World']]], 'favicon' => $icon], JSON_UNESCAPED_SLASHES);
$probe = MinecraftPing::decodePacket("\0" . MinecraftPing::varInt(strlen($packet)) . $packet);
check($probe['icon'] === $icon && $probe['motd'] === 'Hello / World', 'icon and plain MOTD');
Servers::refresh(fn() => $probe);
check(array_column(Servers::snapshot()['items'], 'icon') === [$icon, $icon], 'two large icons');
Servers::refresh(fn($host) => str_starts_with($host, 'build.') ? $sample : throw new RuntimeException());
check(array_column(Servers::snapshot()['items'], 'icon') === [$icon, null], 'partial failure preserves icon');
rejects(fn() => Cache::set('other', [$icon, $icon], 60), 'other cache cap');
rejects(fn() => Cache::set('status', [str_repeat('x', 131072)], 60, 131072), 'status cache cap');
Cache::set('servers:snapshot:v2', ['modded' => ['time' => time(), 'route' => 'line-1',
    'online' => 1, 'motd' => 'ok', 'icon' => 'data:text/html;base64,WA==']], 60);
check(array_column(Servers::snapshot()['items'], 'icon') === [null], 'cached icon validation');

$at = strtotime('2026-06-01T17:00:00+08:00');
foreach ([-36000 => 'day', 1800 => 'dusk', 5401 => 'night'] as $shift => $label) {
    $fallback = Weather::snapshot($at + $shift);
    check($fallback['state'] === $label && $fallback['source'] === 'clock-fallback'
        && $fallback['stale'] && $fallback['temperature_c'] === null && $fallback['weather_code'] === null
        && $fallback['observed_at'] === null, 'local clock');
}
$fixture = [
    'timezone' => 'Asia/Shanghai', 'utc_offset_seconds' => 28800,
    'daily_units' => array_fill_keys(['time', 'sunrise', 'sunset'], 'iso8601'),
    'current_units' => ['time' => 'iso8601', 'temperature_2m' => '°C', 'weather_code' => 'wmo code'],
    'current' => ['time' => '2026-06-01T17:00', 'temperature_2m' => 25.2, 'weather_code' => 3],
    'daily' => ['time' => ['2026-06-01'], 'sunrise' => ['2026-06-01T05:00'], 'sunset' => ['2026-06-01T18:00']],
];
Cache::locked('weather-collector', fn() => check(Weather::refresh(fn() => throw new RuntimeException(), $at) === null, 'busy weather'));
Weather::refresh(fn() => json_encode($fixture), $at);
$good = Weather::snapshot($at);
check(!$good['stale'] && $good['source'] === 'open-meteo' && $good['temperature_c'] === 25.2
    && $good['observed_at'] === '2026-06-01T17:00:00+08:00', 'fresh weather');
foreach ([1199 => 2, 1200 => 1, 1799 => 1, 3599 => 1, 5400 => 1, 7200 => 1] as $delta => $ttl) {
    check(Weather::response($at + $delta)['max_age'] === $ttl, 'weather TTL');
}
foreach ([0 => 'day', 1799 => 'day', 1800 => 'dusk', 3600 => 'dusk', 5400 => 'dusk', 5401 => 'night', 7200 => 'night'] as $shift => $label) {
    $snapshot = Weather::snapshot($at + $shift);
    check($snapshot['source'] === 'open-meteo' && $snapshot['state'] === $label
        && $snapshot['stale'] === ($shift > 1200) && $snapshot['is_day'] === ($shift < 3600), 'weather boundary');
}
check(!Weather::snapshot($at + 1200)['stale'] && Weather::snapshot($at + 1201)['stale'], 'fresh boundary');
check(Weather::snapshot($at + 7201)['source'] === 'clock-fallback'
    && Weather::snapshot($at - 1)['source'] === 'clock-fallback', 'expired or future');
foreach (['{', 'null', str_repeat('x', 65537), json_encode(['current' => []])] as $raw) {
    rejects(fn() => Weather::refresh(fn() => $raw, $at), 'bad response');
}
foreach (['weather_code' => '61', 'temperature_2m' => 200, 'time' => '2026-02-30T12:00'] as $field => $value) {
    $bad = $fixture;
    $bad['current'][$field] = $value;
    rejects(fn() => Weather::refresh(fn() => json_encode($bad), $at), 'bad values');
}
rejects(fn() => Weather::refresh(fn() => throw new RuntimeException('timeout'), $at), 'timeout');
$earlier = $fixture;
$earlier['current']['time'] = '2026-06-01T16:45';
rejects(fn() => Weather::refresh(fn() => json_encode($earlier), $at), 'no timestamp regression');
check(Weather::snapshot($at) === $good, 'failure preserves old data');
$wrongDay = $fixture;
$wrongDay['daily']['time'] = ['2026-05-31'];
rejects(fn() => Weather::refresh(fn() => json_encode($wrongDay), $at), 'daily date mismatch');
foreach ([0, 1, 2, 3, 45, 48] as $code) {
    $fixture['current']['weather_code'] = $code;
    Weather::refresh(fn() => json_encode($fixture), $at);
    check(Weather::snapshot($at)['state'] === 'day', 'dry conditions');
}
foreach ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 97, 99] as $code) {
    $fixture['current']['weather_code'] = $code;
    Weather::refresh(fn() => json_encode($fixture), $at);
    check(Weather::snapshot($at + 3600)['state'] === 'rain'
        && Weather::snapshot($at + 6000)['state'] === 'rain', 'precipitation wins');
}
$weatherSpec = $spec['paths']['/api/v1/weather']['get']['responses'][200]['content']['application/json']['schema'];
check(array_keys($good) === $weatherSpec['required'] && array_keys($fallback) === $weatherSpec['required'], 'weather contract');
Cache::set('weather:ouhai:v1', ['time' => $at, 'temp' => 'bad'], 60);
check(Weather::snapshot($at)['source'] === 'clock-fallback', 'invalid cache');
Cache::replace(CACHE_DIR . '/' . hash('sha256', 'weather:ouhai:v1') . '.json', '{');
check(Weather::snapshot($at)['source'] === 'clock-fallback', 'corrupt cache');
