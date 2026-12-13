<?php
declare(strict_types=1);

namespace Jarvis\Core;

use Jarvis\Security\CredentialStripper;

/** Small JSON-lines logger with size-based rotation. Never logs secrets. */
final class Log
{
    private const MAX_BYTES = 5_000_000;

    public static function info(string $msg, array $ctx = []): void { self::write('info', $msg, $ctx); }
    public static function warning(string $msg, array $ctx = []): void { self::write('warning', $msg, $ctx); }
    public static function error(string $msg, array $ctx = []): void { self::write('error', $msg, $ctx); }

    private static function write(string $level, string $msg, array $ctx): void
    {
        try {
            $file = Config::dataDir('logs') . '/app.log';
            if (is_file($file) && filesize($file) > self::MAX_BYTES) {
                @rename($file, $file . '.1');
            }
            $line = json_encode([
                'ts' => gmdate('c'),
                'level' => $level,
                'req' => Request::id(),
                'msg' => CredentialStripper::strip($msg),
                'ctx' => json_decode(CredentialStripper::strip(json_encode($ctx) ?: '{}'), true),
            ], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
            @file_put_contents($file, $line . "\n", FILE_APPEND | LOCK_EX);
        } catch (\Throwable) {
            // logging must never break a request
        }
    }
}
