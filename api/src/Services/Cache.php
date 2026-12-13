<?php
declare(strict_types=1);

namespace Jarvis\Services;

use Jarvis\Core\Config;

/** Tiny file cache for third-party lookups (weather, calendars). */
final class Cache
{
    public static function get(string $key, int $ttl): mixed
    {
        $f = self::file($key);
        if (is_file($f) && filemtime($f) > time() - $ttl) {
            return json_decode((string) file_get_contents($f), true);
        }
        return null;
    }

    public static function put(string $key, mixed $value): void
    {
        @file_put_contents(self::file($key), json_encode($value), LOCK_EX);
    }

    private static function file(string $key): string
    {
        return Config::dataDir('cache') . '/' . hash('sha256', $key) . '.json';
    }
}
