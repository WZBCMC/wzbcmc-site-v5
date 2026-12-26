<?php
declare(strict_types=1);

namespace WzbcApi;

/** Service-only transport. No request-derived upstream address, cookies or redirects. */
final class SkinClient
{
    private const SUBMIT = '/internal/v1/invite-applications';
    private const LOOKUP = '/api/v1/invite-applications/receipt';

    public function __construct(private array $config)
    {
        $url = $config['skin_internal_url'] ?? '';
        if (!is_string($url) || !preg_match('~\A(?:https://[a-zA-Z0-9.-]+|http://127\.0\.0\.1)(?::[1-9][0-9]{0,4})?\z~D', $url)
            || !filter_var($url, FILTER_VALIDATE_URL) || !extension_loaded('curl')) {
            throw new \RuntimeException('transport_config');
        }
    }

    public function send(string $body, string $ip, ?string $key): array
    {
        $cfg = $this->config;
        $path = $key === null ? self::LOOKUP : self::SUBMIT;
        $timeout = $cfg['skin_timeout_ms'] ?? 2500;
        if (!is_int($timeout) || $timeout < 250 || $timeout > 5000) {
            throw new \RuntimeException('timeout_config');
        }
        $retries = ($cfg['skin_retry_once'] ?? false) === true ? 1 : 0;
        for ($attempt = 0; ; $attempt++) {
            $headers = ['Content-Type: application/json', 'Accept: application/json', 'Expect:'];
            if ($key === null) {
                $headers[] = 'X-Forwarded-For: ' . $ip;
            } else {
                $id = $cfg['skin_invite_key_id'] ?? '';
                $secret = $cfg['skin_invite_secret'] ?? '';
                if (!is_string($id) || !preg_match('/\A[a-z0-9-]{1,32}\z/', $id)
                    || !is_string($secret) || !preg_match('/\A[a-f0-9]{64}\z/', $secret)) {
                    throw new \RuntimeException('signing_config');
                }
                $ts = (string)time();
                $nonce = bin2hex(random_bytes(16));
                $canonical = implode("\n", [$id, $ts, $nonce, 'POST', $path, $key, hash('sha256', $body)]);
                $headers[] = 'X-Invite-Key: ' . $id;
                $headers[] = 'X-Invite-Time: ' . $ts;
                $headers[] = 'X-Invite-Nonce: ' . $nonce;
                $headers[] = 'Idempotency-Key: ' . $key;
                $headers[] = 'X-Invite-Signature: ' . hash_hmac('sha256', $canonical, hex2bin($secret));
            }

            $response = '';
            $ch = curl_init($cfg['skin_internal_url'] . $path);
            curl_setopt_array($ch, [
                CURLOPT_POST => true, CURLOPT_POSTFIELDS => $body, CURLOPT_HTTPHEADER => $headers,
                CURLOPT_PROXY => '', CURLOPT_FOLLOWLOCATION => false, CURLOPT_MAXREDIRS => 0,
                CURLOPT_CONNECTTIMEOUT_MS => min(700, $timeout), CURLOPT_TIMEOUT_MS => $timeout,
                CURLOPT_SSL_VERIFYPEER => true, CURLOPT_SSL_VERIFYHOST => 2,
                CURLOPT_WRITEFUNCTION => static function ($handle, string $bytes) use (&$response): int {
                    if (strlen($response) + strlen($bytes) > 8192) {
                        return 0;
                    }
                    $response .= $bytes;
                    return strlen($bytes);
                },
            ]);
            $ok = curl_exec($ch);
            $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
            $errno = curl_errno($ch);
            unset($ch);
            if ($attempt < $retries && ($status === 503 || in_array($errno, [
                CURLE_OPERATION_TIMEDOUT, CURLE_COULDNT_CONNECT, CURLE_GOT_NOTHING, CURLE_RECV_ERROR,
            ], true))) {
                usleep(random_int(100000, 220000));
                continue;
            }
            if (!$ok || !in_array($status, [200,400,401,403,404,409,429,503], true)) {
                throw new \RuntimeException('upstream');
            }
            // A rejected service signature is not a visitor authentication challenge.
            if ($key !== null && $status === 401) {
                throw new \RuntimeException('upstream_auth');
            }
            if ($status !== 200) {
                return [$status, []];
            }
            $data = json_decode($response, true, 8, JSON_THROW_ON_ERROR);
            return [200, $this->project($data, $key !== null)];
        }
    }

    // Never reflect arbitrary upstream errors, identifiers or URLs.
    private function project(array $data, bool $submission): array
    {
        if ($submission) {
            if (!preg_match('/\A[0-9a-f]{16}\z/', $data['ref'] ?? '')) {
                throw new \RuntimeException('bad_ref');
            }
            return ['ref' => $data['ref']];
        }
        $state = $data['status'] ?? '';
        if (!in_array($state, ['pending','approved','rejected','used','expired'], true)
            || !is_int($data['expiresAt'] ?? null)) {
            throw new \RuntimeException('bad_state');
        }
        $out = ['status' => $state, 'expiresAt' => $data['expiresAt']];
        if ($state === 'approved') {
            $url = $this->config['skin_register_url'] ?? '';
            if (!preg_match('~\A(?:https://[a-zA-Z0-9.-]+|http://127\.0\.0\.1)(?::[1-9][0-9]{0,4})?/register\z~', $url)
                || ($data['registerUrl'] ?? null) !== $url
                || !preg_match('/\A[a-f0-9]{32}\z/', $data['invite_code'] ?? '')) {
                throw new \RuntimeException('bad_approval');
            }
            $out += ['invite_code' => $data['invite_code'], 'registerUrl' => $url];
        } elseif ($state === 'rejected') {
            if (!is_string($data['publicReason'] ?? null) || mb_strlen($data['publicReason'], 'UTF-8') > 300) {
                throw new \RuntimeException('bad_reason');
            }
            $out['publicReason'] = $data['publicReason'];
        }
        return $out;
    }
}
