<?php
declare(strict_types=1);

namespace Jarvis\Security;

/**
 * Redacts credentials from text before it is logged or shown to a model.
 * Ported from OpenJarvis security/credential_stripper.py (Apache-2.0).
 */
final class CredentialStripper
{
    private const PATTERNS = [
        'api_key' => '/\bsk-(?:ant-|proj-)?[A-Za-z0-9_\-]{20,}/',
        'aws_key' => '/\bAKIA[0-9A-Z]{16}\b/',
        'github_token' => '/\bgh[pousr]_[A-Za-z0-9]{36,}\b/',
        'github_pat' => '/\bgithub_pat_[A-Za-z0-9_]{40,}\b/',
        'slack_token' => '/\bxox[abposr]-[0-9A-Za-z\-]+/',
        'google_key' => '/\bAIza[0-9A-Za-z_\-]{35}\b/',
        'bearer_token' => '/Bearer\s+[A-Za-z0-9_\-.=]{20,}/',
        'private_key' => '/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/',
        'password_field' => '/("?(?:password|passwd|pass|secret|api_key|apikey|token)"?\s*[:=]\s*)"[^"]{4,}"/i',
    ];

    public static function strip(string $text): string
    {
        foreach (self::PATTERNS as $name => $re) {
            $text = $name === 'password_field'
                ? (preg_replace($re, '$1"[REDACTED]"', $text) ?? $text)
                : (preg_replace($re, "[REDACTED:$name]", $text) ?? $text);
        }
        return $text;
    }
}
