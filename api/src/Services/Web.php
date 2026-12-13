<?php
declare(strict_types=1);

namespace Jarvis\Services;

use Jarvis\Core\HttpError;
use Jarvis\Security\HttpClient;

/** Weather (Open-Meteo, no key), web search (Tavily / Brave / keyless fallback), page reading. */
final class Web
{
    private const WMO = [
        0 => 'Clear sky', 1 => 'Mainly clear', 2 => 'Partly cloudy', 3 => 'Overcast', 45 => 'Fog', 48 => 'Rime fog',
        51 => 'Light drizzle', 53 => 'Drizzle', 55 => 'Heavy drizzle', 61 => 'Light rain', 63 => 'Rain', 65 => 'Heavy rain',
        66 => 'Freezing rain', 67 => 'Freezing rain', 71 => 'Light snow', 73 => 'Snow', 75 => 'Heavy snow', 77 => 'Snow grains',
        80 => 'Rain showers', 81 => 'Rain showers', 82 => 'Violent showers', 85 => 'Snow showers', 86 => 'Snow showers',
        95 => 'Thunderstorm', 96 => 'Thunderstorm with hail', 99 => 'Thunderstorm with hail',
    ];

    public static function weather(float $lat, float $lon, string $tz): array
    {
        $cacheKey = sprintf('weather_%.2f_%.2f', $lat, $lon);
        if ($cached = Cache::get($cacheKey, 600)) {
            return $cached;
        }
        $url = 'https://api.open-meteo.com/v1/forecast?' . http_build_query([
            'latitude' => $lat, 'longitude' => $lon, 'timezone' => $tz,
            'current' => 'temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,is_day',
            'daily' => 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset',
            'forecast_days' => 4,
        ]);
        try {
            $res = HttpClient::json('GET', $url, [], null, 15);
        } catch (\Throwable) {
            throw new HttpError(503, 'Weather service unreachable right now.');
        }
        if ($res['status'] !== 200 || !$res['data']) {
            throw new HttpError(502, 'Weather service unavailable.');
        }
        $c = $res['data']['current'];
        $d = $res['data']['daily'];
        $out = [
            'temperature' => round((float) $c['temperature_2m']),
            'feels_like' => round((float) $c['apparent_temperature']),
            'humidity' => (int) $c['relative_humidity_2m'],
            'wind_kmh' => round((float) $c['wind_speed_10m']),
            'code' => (int) $c['weather_code'],
            'is_day' => (bool) $c['is_day'],
            'condition' => self::WMO[(int) $c['weather_code']] ?? 'Unknown',
            'forecast' => array_map(fn ($i) => [
                'date' => $d['time'][$i],
                'min' => round((float) $d['temperature_2m_min'][$i]),
                'max' => round((float) $d['temperature_2m_max'][$i]),
                'rain_chance' => $d['precipitation_probability_max'][$i],
                'condition' => self::WMO[(int) $d['weather_code'][$i]] ?? 'Unknown',
            ], array_keys($d['time'])),
        ];
        Cache::put($cacheKey, $out);
        return $out;
    }

    public static function geocode(string $place): ?array
    {
        $res = HttpClient::json('GET', 'https://geocoding-api.open-meteo.com/v1/search?' . http_build_query(['name' => $place, 'count' => 1]), [], null, 15);
        $r = $res['data']['results'][0] ?? null;
        return $r ? ['name' => $r['name'] . (isset($r['country_code']) ? ', ' . $r['country_code'] : ''), 'lat' => $r['latitude'], 'lon' => $r['longitude'], 'timezone' => $r['timezone'] ?? 'UTC'] : null;
    }

    /** @return array{provider:string, results: array<int, array{title:string,url:string,snippet:string}>} */
    public static function search(int $userId, string $query): array
    {
        $tavily = Settings::get($userId, 'tavily_api_key');
        if ($tavily !== '') {
            $res = HttpClient::json('POST', 'https://api.tavily.com/search', ['Authorization' => 'Bearer ' . $tavily], [
                'query' => $query, 'max_results' => 6, 'include_answer' => true,
            ], 30);
            if ($res['status'] === 200) {
                return ['provider' => 'tavily', 'answer' => $res['data']['answer'] ?? null, 'results' => array_map(fn ($r) => [
                    'title' => $r['title'] ?? '', 'url' => $r['url'] ?? '', 'snippet' => mb_substr($r['content'] ?? '', 0, 500),
                ], $res['data']['results'] ?? [])];
            }
        }
        $brave = Settings::get($userId, 'brave_api_key');
        if ($brave !== '') {
            $res = HttpClient::json('GET', 'https://api.search.brave.com/res/v1/web/search?' . http_build_query(['q' => $query, 'count' => 6]), ['X-Subscription-Token' => $brave], null, 30);
            if ($res['status'] === 200) {
                return ['provider' => 'brave', 'results' => array_map(fn ($r) => [
                    'title' => $r['title'] ?? '', 'url' => $r['url'] ?? '', 'snippet' => strip_tags($r['description'] ?? ''),
                ], $res['data']['web']['results'] ?? [])];
            }
        }
        return self::keylessSearch($query);
    }

    /** Keyless fallback: DuckDuckGo HTML results, then Wikipedia. */
    private static function keylessSearch(string $query): array
    {
        try {
            $res = HttpClient::request('POST', 'https://html.duckduckgo.com/html/', ['Content-Type' => 'application/x-www-form-urlencoded'], http_build_query(['q' => $query]), 20, 2_000_000, true);
            $results = [];
            if ($res['status'] === 200 && preg_match_all('#<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>(.*?)</a>.*?<a[^>]+class="result__snippet"[^>]*>(.*?)</a>#s', $res['body'], $m, PREG_SET_ORDER)) {
                foreach (array_slice($m, 0, 6) as $hit) {
                    $url = html_entity_decode($hit[1]);
                    if (preg_match('#uddg=([^&]+)#', $url, $u)) {
                        $url = urldecode($u[1]);
                    }
                    $results[] = ['title' => html_entity_decode(strip_tags($hit[2])), 'url' => $url, 'snippet' => html_entity_decode(strip_tags($hit[3]))];
                }
            }
            if ($results) {
                return ['provider' => 'duckduckgo', 'results' => $results];
            }
        } catch (\Throwable) {
        }
        $res = HttpClient::json('GET', 'https://en.wikipedia.org/w/api.php?' . http_build_query([
            'action' => 'query', 'list' => 'search', 'srsearch' => $query, 'format' => 'json', 'srlimit' => 5,
        ]), [], null, 20);
        return ['provider' => 'wikipedia', 'results' => array_map(fn ($r) => [
            'title' => $r['title'], 'url' => 'https://en.wikipedia.org/wiki/' . rawurlencode(str_replace(' ', '_', $r['title'])),
            'snippet' => html_entity_decode(strip_tags($r['snippet'])),
        ], $res['data']['query']['search'] ?? [])];
    }

    /** Fetch a public page and reduce it to readable text (SSRF-protected). */
    public static function readPage(string $url, int $maxChars = 12000): array
    {
        $res = HttpClient::request('GET', $url, ['Accept' => 'text/html,text/plain;q=0.9,*/*;q=0.5'], null, 20, 3_000_000);
        if ($res['status'] >= 400) {
            throw new HttpError(502, 'The page returned HTTP ' . $res['status'] . '.');
        }
        $type = $res['headers']['content-type'] ?? '';
        $body = $res['body'];
        $title = '';
        if (str_contains($type, 'html') || str_starts_with(ltrim($body), '<')) {
            if (preg_match('#<title[^>]*>(.*?)</title>#is', $body, $t)) {
                $title = trim(html_entity_decode($t[1]));
            }
            $body = preg_replace('#<(script|style|noscript|svg|nav|footer|header)[^>]*>.*?</\1>#is', ' ', $body) ?? $body;
            $body = preg_replace('#<(br|p|div|li|h[1-6]|tr)[^>]*>#i', "\n", $body) ?? $body;
            $body = html_entity_decode(strip_tags($body), ENT_QUOTES | ENT_HTML5);
        }
        $body = trim(preg_replace("/[ \t]+/", ' ', preg_replace("/\n\s*\n+/", "\n\n", $body) ?? $body) ?? $body);
        return ['title' => $title, 'url' => $url, 'text' => mb_substr($body, 0, $maxChars), 'truncated' => mb_strlen($body) > $maxChars];
    }
}
