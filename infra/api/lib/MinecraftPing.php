<?php

declare(strict_types=1);
namespace WzbcApi;

/** CLI-only Java status request. No Query/RCON, player sample, max-capacity or remote content execution. */
final class MinecraftPing
{
    public function __construct(
        private readonly ?\Closure $resolver = null,
        private readonly ?\Closure $transport = null,
        private readonly ?\Closure $clock = null,
    ) {}

    private function now(): float
    {
        return $this->clock ? ($this->clock)() : hrtime(true) / 1e9;
    }

    /** @return array{players_online:int,motd:string,icon:?string} */
    public function probe(string $host): array
    {
        $allowed = [];
        foreach (Servers::CATALOG as $server) {
            foreach ($server['routes'] as $route) { $allowed[] = $route['address']; }
        }
        if (!in_array($host, $allowed, true)) { throw new \RuntimeException('host_not_allowed'); }
        $deadline = $this->now() + 2.5;
        [$addresses, $port] = $this->resolver ? ($this->resolver)($host) : $this->resolve($host, $deadline);
        if (!$addresses || !is_int($port) || $port < 1 || $port > 65535) {
            throw new \RuntimeException('invalid_srv');
        }
        // Check the complete set before deduplication and before any connection.
        foreach ($addresses as $ip) {
            if (!is_string($ip) || !self::isPublicAddress($ip)) {
                throw new \RuntimeException('non_public_target');
            }
        }
        $targets = array_slice(array_unique($addresses), 0, 3);
        $exchange = $this->transport ?? $this->exchange(...);
        $failure = new \RuntimeException('timeout');
        foreach ($targets as $index => $ip) {
            $now = $this->now();
            if ($deadline - $now < 0.001) {
                throw new \RuntimeException('timeout');
            }
            $until = $now + ($deadline - $now) / (count($targets) - $index);
            try {
                $result = $exchange($host, $ip, $port, $until);
                if ($this->now() <= $until) {
                    return $result;
                }
                $failure = new \RuntimeException('timeout');
            } catch (\RuntimeException | \JsonException $error) {
                $failure = $error;
            }
        }
        throw $failure;
    }

    private function resolve(string $host, float $deadline): array
    {
        $target = $host; $port = 25565;
        $records = @dns_get_record('_minecraft._tcp.' . $host, DNS_SRV);
        if ($records === false) { throw new \RuntimeException('srv_lookup_failed'); }
        if ($records !== []) {
            usort($records, static fn(array $a, array $b): int => ($a['pri'] ?? 0) <=> ($b['pri'] ?? 0));
            $target = rtrim((string) ($records[0]['target'] ?? ''), '.');
            $port = (int) ($records[0]['port'] ?? 0);
        }
        if ($target === '' || $port < 1 || $port > 65535) { throw new \RuntimeException('invalid_srv'); }
        if ($this->now() >= $deadline) { throw new \RuntimeException('timeout'); }
        $addresses = @gethostbynamel($target);
        if (!$addresses) { throw new \RuntimeException('dns_failed'); }
        return [$addresses, $port];
    }

    private function exchange(string $host, string $ip, int $port, float $deadline): array
    {
        $left = $deadline - $this->now();
        if ($left < 0.000001) { throw new \RuntimeException('timeout'); }
        $socket = @stream_socket_client('tcp://' . $ip . ':' . $port, $errno, $error, $left);
        if ($socket === false) { throw new \RuntimeException('connect_failed'); }
        try {
            // Handshake uses public route hostname, not private/SRV alias.
            $hello = self::varInt(0) . self::varInt(763) . self::varInt(strlen($host)) . $host . pack('n', $port) . self::varInt(1);
            $request = self::varInt(strlen($hello)) . $hello . "\x01\x00";
            $written = 0;
            while ($written < strlen($request)) {
                $this->deadline($socket, $deadline);
                $n = @fwrite($socket, substr($request, $written));
                if (!$n) { throw new \RuntimeException('write_failed'); }
                $written += $n;
            }
            $length = 0;
            for ($i = 0; $i < 5; ++$i) {
                $byte = ord($this->read($socket, 1, $deadline));
                $length |= ($byte & 127) << ($i * 7);
                if (($byte & 128) === 0) { break; }
                if ($i === 4) { throw new \RuntimeException('bad_length'); }
            }
            if ($length < 3 || $length > 65536) { throw new \RuntimeException('packet_limit'); }
            return self::decodePacket($this->read($socket, $length, $deadline));
        } finally { fclose($socket); }
    }

    public static function isPublicAddress(string $ip): bool
    {
        $number = ip2long($ip);
        if ($number === false || long2ip($number) !== $ip) { return false; }
        // Conservative IPv4 unicast allow boundary; reject private, CGNAT, metadata,
        // documentation, benchmarking, multicast and reserved ranges before connect.
        foreach ([[0x00000000,8],[0x0a000000,8],[0x64400000,10],[0x7f000000,8],
            [0xa9fe0000,16],[0xac100000,12],[0xc0000000,24],[0xc0000200,24],
            [0xc0586300,24],[0xc0a80000,16],[0xc6120000,15],[0xc6336400,24],
            [0xcb007100,24],[0xe0000000,4],[0xf0000000,4]] as [$network, $bits]) {
            $mask = (0xffffffff << (32 - $bits)) & 0xffffffff;
            if (($number & $mask) === $network) { return false; }
        }
        return true;
    }

    /** @param resource $socket */
    private function deadline($socket, float $deadline): void
    {
        $left = $deadline - $this->now();
        if ($left <= 0) { throw new \RuntimeException('timeout'); }
        $micros = max(1, (int) ($left * 1e6));
        if (!stream_set_timeout($socket, intdiv($micros, 1000000), $micros % 1000000)) {
            throw new \RuntimeException('timeout');
        }
    }

    /** @param resource $socket */
    private function read($socket, int $length, float $deadline): string
    {
        $data = '';
        while (strlen($data) < $length) {
            $this->deadline($socket, $deadline);
            $part = @fread($socket, $length - strlen($data));
            if ($part === false || $part === '') { throw new \RuntimeException('short_read'); }
            $data .= $part;
        }
        return $data;
    }

    public static function varInt(int $value): string
    {
        if ($value < 0) { throw new \RuntimeException('negative_varint'); }
        $out = '';
        do { $byte = $value & 127; $value >>= 7; $out .= chr($byte | ($value > 0 ? 128 : 0)); } while ($value > 0);
        return $out;
    }

    private static function takeVarInt(string $packet, int &$offset): int
    {
        $value = 0;
        for ($i = 0; $i < 5; ++$i) {
            if (!isset($packet[$offset])) { throw new \RuntimeException('short_varint'); }
            $byte = ord($packet[$offset++]); $value |= ($byte & 127) << ($i * 7);
            if (($byte & 128) === 0) { return $value; }
        }
        throw new \RuntimeException('bad_varint');
    }

    /** @return array{players_online:int,motd:string,icon:?string} */
    public static function decodePacket(string $packet): array
    {
        if (strlen($packet) > 65536) { throw new \RuntimeException('packet_limit'); }
        $offset = 0;
        if (self::takeVarInt($packet, $offset) !== 0) { throw new \RuntimeException('packet_id'); }
        $length = self::takeVarInt($packet, $offset);
        if ($length !== strlen($packet) - $offset) { throw new \RuntimeException('json_length'); }
        $data = json_decode(substr($packet, $offset), true, 32, JSON_THROW_ON_ERROR);
        if (!is_array($data) || !is_array($data['players'] ?? null)
            || !is_int($data['players']['online'] ?? null)
            || $data['players']['online'] < 0 || $data['players']['online'] > 1000000) {
            throw new \RuntimeException('invalid_players');
        }
        $text = str_replace(["\r\n", "\r"], "\n", self::plain($data['description'] ?? '', 0));
        $text = preg_replace('/§[0-9a-fk-orx]|[\x00-\x09\x0B-\x1F\x7F]/iu', '', $text) ?? '';
        $text = preg_replace('/\s*\n\s*/u', ' / ', $text) ?? '';
        preg_match('/^.{0,500}/us', $text, $match);
        return [
            'players_online' => $data['players']['online'],
            'motd' => trim($match[0] ?? ''),
            'icon' => Servers::icon($data['favicon'] ?? null),
        ];
    }

    private static function plain(mixed $value, int $depth): string
    {
        if ($depth > 16) { return ''; }
        if (is_string($value)) { return $value; }
        if (!is_array($value)) { return ''; }
        if (array_is_list($value)) {
            return implode('', array_map(static fn(mixed $v): string => self::plain($v, $depth + 1), $value));
        }
        return (is_string($value['text'] ?? null) ? $value['text'] : '') . self::plain($value['extra'] ?? [], $depth + 1);
    }
}
