<?php
declare(strict_types=1);

namespace Jarvis\Core;

/** Fixed-window rate limiter stored in the database (works on shared hosting). */
final class RateLimiter
{
    public static function hit(string $key, int $max, int $windowSeconds): void
    {
        if (!self::allow($key, $max, $windowSeconds)) {
            throw new HttpError(429, 'Too many requests. Please slow down.', ['retry_after' => $windowSeconds]);
        }
    }

    public static function allow(string $key, int $max, int $windowSeconds): bool
    {
        $window = intdiv(time(), $windowSeconds) * $windowSeconds;
        $k = substr(hash('sha256', $key), 0, 40);
        $updated = Db::exec('UPDATE rate_limits SET hits = hits + 1 WHERE rkey = ? AND window_start = ?', [$k, $window]);
        if ($updated === 0) {
            try {
                Db::insert('rate_limits', ['rkey' => $k, 'window_start' => $window, 'hits' => 1]);
            } catch (\PDOException) {
                Db::exec('UPDATE rate_limits SET hits = hits + 1 WHERE rkey = ? AND window_start = ?', [$k, $window]);
            }
        }
        if (random_int(1, 200) === 1) {
            Db::exec('DELETE FROM rate_limits WHERE window_start < ?', [time() - 86400]);
        }
        $hits = (int) Db::value('SELECT hits FROM rate_limits WHERE rkey = ? AND window_start = ?', [$k, $window]);
        return $hits <= $max;
    }

    public static function count(string $key, int $windowSeconds): int
    {
        $window = intdiv(time(), $windowSeconds) * $windowSeconds;
        $k = substr(hash('sha256', $key), 0, 40);
        return (int) Db::value('SELECT hits FROM rate_limits WHERE rkey = ? AND window_start = ?', [$k, $window]);
    }
}
