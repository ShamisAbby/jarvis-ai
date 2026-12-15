<?php
declare(strict_types=1);

namespace Jarvis\Services;

use Jarvis\Core\Config;
use Jarvis\Core\Crypto;
use Jarvis\Core\Db;
use Jarvis\Core\HttpError;

/**
 * Per-user settings. Secret settings are encrypted at rest and are never
 * returned to the browser — only whether they are set.
 */
final class Settings
{
    /** key => [default, type, max/allowed] */
    public const SCHEMA = [
        'assistant_name' => ['JARVIS', 'string', 40],
        'user_title' => ['Sir', 'string', 40],
        'personality' => ['Calm, precise and quietly witty, like a British butler who is also a brilliant engineer. Concise by default; detailed when asked.', 'string', 2000],
        'custom_instructions' => ['', 'string', 4000],
        'provider' => ['anthropic', 'enum', ['anthropic', 'openai', 'gemini', 'openrouter', 'local']],
        'model' => ['', 'string', 100],
        'temperature' => ['0.7', 'string', 5],
        'voice_engine' => ['browser', 'enum', ['browser', 'elevenlabs', 'openai']],
        'voice_name' => ['', 'string', 120],
        'voice_rate' => ['1', 'string', 5],
        'voice_pitch' => ['1', 'string', 5],
        'elevenlabs_voice_id' => ['JBFqnCBsd6RMkjVDRZzb', 'string', 64],
        'speech_lang' => ['en-GB', 'string', 16],
        'wake_word' => ['0', 'bool', null],
        'listen_mode' => ['wake', 'enum', ['push', 'wake', 'open']],
        'clap_wake' => ['1', 'bool', null],
        'acknowledge' => ['1', 'bool', null],
        'auto_approve_medium' => ['0', 'bool', null],
        'auto_speak' => ['1', 'bool', null],
        'accent_hue' => ['190', 'string', 3],
        'location_name' => ['Zanzibar, TZ', 'string', 80],
        'location_lat' => ['-6.1659', 'string', 12],
        'location_lon' => ['39.2026', 'string', 12],
        'timezone' => ['Africa/Dar_es_Salaam', 'string', 64],
        'world_clocks' => ['Europe/London,America/New_York,Asia/Dubai,Asia/Tokyo,Africa/Dar_es_Salaam', 'string', 400],
        'agent_url' => ['http://127.0.0.1:8787', 'string', 200],
        'calendar_ics_urls' => ['', 'secret', 2000],
        'imap_host' => ['', 'string', 200],
        'imap_user' => ['', 'string', 200],
        'imap_password' => ['', 'secret', 300],
        'anthropic_api_key' => ['', 'secret', 300],
        'openai_api_key' => ['', 'secret', 300],
        'gemini_api_key' => ['', 'secret', 300],
        'openrouter_api_key' => ['', 'secret', 300],
        'elevenlabs_api_key' => ['', 'secret', 300],
        'tavily_api_key' => ['', 'secret', 300],
        'brave_api_key' => ['', 'secret', 300],
    ];

    /** Server-wide environment fallbacks for secrets. */
    private const ENV_FALLBACK = [
        'anthropic_api_key' => 'ANTHROPIC_API_KEY',
        'openai_api_key' => 'OPENAI_API_KEY',
        'gemini_api_key' => 'GEMINI_API_KEY',
        'openrouter_api_key' => 'OPENROUTER_API_KEY',
        'elevenlabs_api_key' => 'ELEVENLABS_API_KEY',
        'tavily_api_key' => 'TAVILY_API_KEY',
        'brave_api_key' => 'BRAVE_SEARCH_API_KEY',
    ];

    private static array $cache = [];

    public static function all(int $userId): array
    {
        if (isset(self::$cache[$userId])) {
            return self::$cache[$userId];
        }
        $out = [];
        foreach (self::SCHEMA as $k => [$default]) {
            $out[$k] = $default;
        }
        if ($userId === 0) {
            return $out;
        }
        if (Config::get('DEFAULT_PROVIDER') !== '') {
            $out['provider'] = Config::get('DEFAULT_PROVIDER');
        }
        if (Config::get('DEFAULT_MODEL') !== '') {
            $out['model'] = Config::get('DEFAULT_MODEL');
        }
        foreach (Db::all('SELECT skey, value, encrypted FROM settings WHERE user_id = ?', [$userId]) as $row) {
            if (!array_key_exists($row['skey'], self::SCHEMA)) {
                continue;
            }
            try {
                $out[$row['skey']] = $row['encrypted'] ? Crypto::decrypt($row['value']) : $row['value'];
            } catch (\Throwable) {
                $out[$row['skey']] = '';
            }
        }
        return self::$cache[$userId] = $out;
    }

    public static function get(int $userId, string $key): string
    {
        $v = self::all($userId)[$key] ?? '';
        if ($v === '' && isset(self::ENV_FALLBACK[$key])) {
            return Config::get(self::ENV_FALLBACK[$key]);
        }
        return $v;
    }

    /** Values safe to send to the browser. */
    public static function public(int $userId): array
    {
        $all = self::all($userId);
        $out = [];
        foreach (self::SCHEMA as $k => [, $type]) {
            if ($type === 'secret') {
                $out[$k] = ['set' => self::get($userId, $k) !== '', 'source' => ($all[$k] ?? '') !== '' ? 'user' : (self::get($userId, $k) !== '' ? 'server' : 'none')];
            } else {
                $out[$k] = $all[$k];
            }
        }
        return $out;
    }

    /** @return string[] keys changed */
    public static function save(int $userId, array $in): array
    {
        $changed = [];
        foreach ($in as $k => $v) {
            if (!isset(self::SCHEMA[$k])) {
                throw new HttpError(422, "Unknown setting '$k'.");
            }
            [, $type, $rule] = self::SCHEMA[$k];
            if ($type === 'bool') {
                $v = filter_var($v, FILTER_VALIDATE_BOOLEAN) ? '1' : '0';
            } elseif (!is_string($v) && !is_numeric($v)) {
                throw new HttpError(422, "Setting '$k' must be text.");
            }
            $v = trim((string) $v);
            if ($type === 'enum' && !in_array($v, $rule, true)) {
                throw new HttpError(422, "Setting '$k' must be one of " . implode(', ', $rule) . '.');
            }
            if (($type === 'string' || $type === 'secret') && mb_strlen($v) > $rule) {
                throw new HttpError(422, "Setting '$k' is too long.");
            }
            self::validateValue($k, $v);
            $encrypted = $type === 'secret' && $v !== '';
            $stored = $encrypted ? Crypto::encrypt($v) : $v;
            Db::exec('DELETE FROM settings WHERE user_id = ? AND skey = ?', [$userId, $k]);
            if (!($type === 'secret' && $v === '')) {
                Db::insert('settings', ['user_id' => $userId, 'skey' => $k, 'value' => $stored, 'encrypted' => $encrypted ? 1 : 0, 'updated_at' => Db::now()]);
            }
            $changed[] = $k;
        }
        unset(self::$cache[$userId]);
        return $changed;
    }

    private static function validateValue(string $k, string $v): void
    {
        $num = fn () => is_numeric($v) || throw new HttpError(422, "Setting '$k' must be a number.");
        match ($k) {
            'temperature', 'voice_rate', 'voice_pitch', 'location_lat', 'location_lon', 'accent_hue' => $num(),
            'timezone' => in_array($v, \DateTimeZone::listIdentifiers(), true) || throw new HttpError(422, 'Unknown time zone.'),
            'world_clocks' => array_map(fn ($z) => in_array(trim($z), \DateTimeZone::listIdentifiers(), true) || throw new HttpError(422, "Unknown time zone '$z'."), array_filter(explode(',', $v))),
            'agent_url' => ($v === '' || preg_match('#^https?://(127\.0\.0\.1|localhost|\[::1\])(:\d+)?/?$#', $v)) || throw new HttpError(422, 'The agent URL must point to this computer (127.0.0.1 or localhost).'),
            default => null,
        };
    }
}
