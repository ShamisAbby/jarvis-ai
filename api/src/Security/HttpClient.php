<?php
declare(strict_types=1);

namespace Jarvis\Security;

use Jarvis\Core\HttpError;

/**
 * Outbound HTTP with SSRF protection (ideas from OpenJarvis security/ssrf.py):
 * only http(s), no private/loopback/link-local targets, the resolved IP is
 * pinned with CURLOPT_RESOLVE so DNS cannot change between check and use,
 * no automatic redirects (each hop is re-checked), bounded size and time.
 */
final class HttpClient
{
    /**
     * @return array{status:int, body:string, headers:array<string,string>}
     */
    public static function request(string $method, string $url, array $headers = [], ?string $body = null, int $timeout = 30, int $maxBytes = 8_000_000, bool $trusted = false): array
    {
        for ($hop = 0; $hop < 4; $hop++) {
            [$host, $port, $ip] = self::vet($url, $trusted);
            $ch = curl_init($url);
            $respHeaders = [];
            $buffer = '';
            $opts = [
                CURLOPT_CUSTOMREQUEST => $method,
                CURLOPT_RETURNTRANSFER => false,
                CURLOPT_FOLLOWLOCATION => false,
                CURLOPT_TIMEOUT => $timeout,
                CURLOPT_CONNECTTIMEOUT => 10,
                CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
                CURLOPT_HTTPHEADER => array_map(fn ($k, $v) => "$k: $v", array_keys($headers), $headers),
                CURLOPT_USERAGENT => 'JarvisAI/1.0 (+https://jarvis.shamisaziz.com)',
                CURLOPT_HEADERFUNCTION => function ($ch, $line) use (&$respHeaders) {
                    $parts = explode(':', $line, 2);
                    if (count($parts) === 2) {
                        $respHeaders[strtolower(trim($parts[0]))] = trim($parts[1]);
                    }
                    return strlen($line);
                },
                CURLOPT_WRITEFUNCTION => function ($ch, $chunk) use (&$buffer, $maxBytes) {
                    $buffer .= $chunk;
                    return strlen($buffer) > $maxBytes ? 0 : strlen($chunk);
                },
            ];
            if ($ip !== null) {
                $opts[CURLOPT_RESOLVE] = ["$host:$port:$ip"];
            }
            if ($body !== null) {
                $opts[CURLOPT_POSTFIELDS] = $body;
            }
            curl_setopt_array($ch, $opts);
            $ok = curl_exec($ch);
            $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
            $err = curl_error($ch);
            curl_close($ch);
            if ($ok === false && strlen($buffer) <= $maxBytes) {
                throw new HttpError(502, 'Upstream request failed: ' . $err);
            }
            if ($status >= 300 && $status < 400 && isset($respHeaders['location'])) {
                $url = self::resolveRedirect($url, $respHeaders['location']);
                $method = 'GET';
                $body = null;
                continue;
            }
            return ['status' => $status, 'body' => $buffer, 'headers' => $respHeaders];
        }
        throw new HttpError(502, 'Too many redirects.');
    }

    public static function json(string $method, string $url, array $headers = [], ?array $payload = null, int $timeout = 60, bool $trusted = true): array
    {
        $headers += ['Content-Type' => 'application/json', 'Accept' => 'application/json'];
        $res = self::request($method, $url, $headers, $payload === null ? null : (string) json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), $timeout, 20_000_000, $trusted);
        $data = json_decode($res['body'], true);
        return ['status' => $res['status'], 'data' => is_array($data) ? $data : null, 'body' => $res['body'], 'headers' => $res['headers']];
    }

    /** @return array{0:string,1:int,2:?string} */
    public static function vet(string $url, bool $trusted = false): array
    {
        $p = parse_url($url);
        if (!$p || !in_array(strtolower($p['scheme'] ?? ''), ['http', 'https'], true) || empty($p['host'])) {
            throw new HttpError(400, 'Only http(s) URLs are allowed.');
        }
        if (isset($p['user']) || isset($p['pass'])) {
            throw new HttpError(400, 'URLs with credentials are not allowed.');
        }
        $host = strtolower(trim($p['host'], '[]'));
        $port = (int) ($p['port'] ?? (strtolower($p['scheme']) === 'https' ? 443 : 80));
        if ($trusted) {
            return [$host, $port, null];
        }
        if (in_array($host, ['localhost', 'metadata.google.internal'], true) || str_ends_with($host, '.local') || str_ends_with($host, '.internal')) {
            throw new HttpError(400, 'That address is not allowed.');
        }
        $ips = filter_var($host, FILTER_VALIDATE_IP) ? [$host] : array_merge(
            gethostbynamel($host) ?: [],
            array_column(@dns_get_record($host, DNS_AAAA) ?: [], 'ipv6')
        );
        if (!$ips) {
            throw new HttpError(400, 'Could not resolve host.');
        }
        foreach ($ips as $ip) {
            if (self::isPrivate($ip)) {
                throw new HttpError(400, 'Requests to private or internal addresses are blocked.');
            }
        }
        return [$host, $port, $ips[0]];
    }

    public static function isPrivate(string $ip): bool
    {
        if (!filter_var($ip, FILTER_VALIDATE_IP)) {
            return true;
        }
        // IPv4-mapped / embedded IPv6 (::ffff:10.0.0.1)
        if (preg_match('/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i', $ip, $m)) {
            $ip = $m[1];
        }
        if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) === false) {
            return true;
        }
        $blocked = ['100.64.0.0/10', '169.254.0.0/16', '0.0.0.0/8', '192.0.0.0/24', '198.18.0.0/15'];
        if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) {
            $n = ip2long($ip);
            foreach ($blocked as $cidr) {
                [$net, $bits] = explode('/', $cidr);
                $mask = -1 << (32 - (int) $bits);
                if (($n & $mask) === (ip2long($net) & $mask)) {
                    return true;
                }
            }
        } elseif (preg_match('/^(fe80|fc|fd|::1$|::$)/i', $ip)) {
            return true;
        }
        return false;
    }

    private static function resolveRedirect(string $base, string $loc): string
    {
        if (preg_match('#^https?://#i', $loc)) {
            return $loc;
        }
        $p = parse_url($base);
        $origin = $p['scheme'] . '://' . $p['host'] . (isset($p['port']) ? ':' . $p['port'] : '');
        return str_starts_with($loc, '/') ? $origin . $loc : $origin . rtrim(dirname($p['path'] ?? '/'), '/') . '/' . $loc;
    }
}
