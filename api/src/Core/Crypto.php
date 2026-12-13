<?php
declare(strict_types=1);

namespace Jarvis\Core;

/** AES-256-GCM for secrets stored in the database (API keys, IMAP password…). */
final class Crypto
{
    private static function key(): string
    {
        $hex = Config::get('APP_KEY');
        if (!preg_match('/^[0-9a-f]{64}$/i', $hex)) {
            throw new \RuntimeException('APP_KEY must be 64 hex characters.');
        }
        return hex2bin($hex);
    }

    public static function encrypt(string $plain): string
    {
        $iv = random_bytes(12);
        $tag = '';
        $cipher = openssl_encrypt($plain, 'aes-256-gcm', self::key(), OPENSSL_RAW_DATA, $iv, $tag);
        if ($cipher === false) {
            throw new \RuntimeException('Encryption failed.');
        }
        return 'v1:' . base64_encode($iv . $tag . $cipher);
    }

    public static function decrypt(string $stored): string
    {
        if (!str_starts_with($stored, 'v1:')) {
            throw new \RuntimeException('Unknown secret format.');
        }
        $raw = base64_decode(substr($stored, 3), true);
        if ($raw === false || strlen($raw) < 29) {
            throw new \RuntimeException('Corrupt secret.');
        }
        $plain = openssl_decrypt(substr($raw, 28), 'aes-256-gcm', self::key(), OPENSSL_RAW_DATA, substr($raw, 0, 12), substr($raw, 12, 16));
        if ($plain === false) {
            throw new \RuntimeException('Secret could not be decrypted (APP_KEY changed?).');
        }
        return $plain;
    }
}
