<?php
declare(strict_types=1);

namespace Jarvis\Core;

/** Input validation helpers. Every controller reads input through these. */
final class V
{
    public static function str(array $in, string $key, int $max, bool $required = true, string $default = ''): string
    {
        $v = $in[$key] ?? null;
        if ($v === null || $v === '') {
            if ($required) {
                throw new HttpError(422, "Field '$key' is required.");
            }
            return $default;
        }
        if (!is_string($v) && !is_numeric($v)) {
            throw new HttpError(422, "Field '$key' must be text.");
        }
        $v = trim((string) $v);
        // strip control chars except newline/tab
        $v = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', $v) ?? '';
        if (mb_strlen($v) > $max) {
            throw new HttpError(422, "Field '$key' is too long (max $max characters).");
        }
        if ($required && $v === '') {
            throw new HttpError(422, "Field '$key' is required.");
        }
        return $v;
    }

    public static function enum(array $in, string $key, array $allowed, string $default): string
    {
        $v = $in[$key] ?? $default;
        if (!is_string($v) || !in_array($v, $allowed, true)) {
            throw new HttpError(422, "Field '$key' must be one of: " . implode(', ', $allowed));
        }
        return $v;
    }

    public static function bool(array $in, string $key, bool $default = false): bool
    {
        $v = $in[$key] ?? $default;
        return filter_var($v, FILTER_VALIDATE_BOOLEAN);
    }

    public static function int(array $in, string $key, int $min, int $max, int $default): int
    {
        $v = $in[$key] ?? $default;
        if (!is_numeric($v)) {
            throw new HttpError(422, "Field '$key' must be a number.");
        }
        return max($min, min($max, (int) $v));
    }

    /** Accepts ISO-8601 (any offset) or null; returns UTC 'Y-m-d H:i:s' or null. */
    public static function datetime(array $in, string $key, bool $required = false): ?string
    {
        $v = $in[$key] ?? null;
        if ($v === null || $v === '') {
            if ($required) {
                throw new HttpError(422, "Field '$key' is required.");
            }
            return null;
        }
        if (!is_string($v) || ($ts = strtotime($v)) === false) {
            throw new HttpError(422, "Field '$key' must be a date/time.");
        }
        return gmdate('Y-m-d H:i:s', $ts);
    }

    public static function iso(?string $utc): ?string
    {
        return $utc ? gmdate('Y-m-d\TH:i:s\Z', strtotime($utc . ' UTC')) : null;
    }
}
