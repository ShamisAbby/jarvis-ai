<?php
declare(strict_types=1);

namespace Jarvis\Services;

use Jarvis\Core\HttpError;

/**
 * Read-only email over IMAP (PHP imap extension). Jarvis can list and read
 * messages and draft replies; it never sends mail on its own.
 * For Gmail use imap.gmail.com with an App Password.
 */
final class Mail
{
    private static function open(int $userId, string $folder = 'INBOX')
    {
        if (!function_exists('imap_open')) {
            throw new HttpError(501, 'The IMAP extension is not available on this server.');
        }
        $host = Settings::get($userId, 'imap_host');
        $user = Settings::get($userId, 'imap_user');
        $pass = Settings::get($userId, 'imap_password');
        if ($host === '' || $user === '' || $pass === '') {
            throw new HttpError(424, 'Email is not connected. Add IMAP details in Settings → Integrations.');
        }
        if (!preg_match('/^[A-Za-z0-9.\-]+$/', $host)) {
            throw new HttpError(422, 'Invalid IMAP host.');
        }
        imap_timeout(IMAP_OPENTIMEOUT, 15);
        imap_timeout(IMAP_READTIMEOUT, 20);
        $mbox = @imap_open('{' . $host . ':993/imap/ssl}' . $folder, $user, $pass, OP_READONLY, 1);
        if (!$mbox) {
            $err = imap_last_error() ?: 'unknown error';
            imap_errors();
            throw new HttpError(502, 'Could not connect to the mailbox: ' . $err);
        }
        return $mbox;
    }

    public static function recent(int $userId, int $limit = 10, bool $unreadOnly = false): array
    {
        $mbox = self::open($userId);
        try {
            $ids = imap_search($mbox, $unreadOnly ? 'UNSEEN' : 'ALL', SE_UID) ?: [];
            rsort($ids);
            $out = [];
            foreach (array_slice($ids, 0, $limit) as $uid) {
                $h = imap_fetch_overview($mbox, (string) $uid, FT_UID)[0] ?? null;
                if (!$h) {
                    continue;
                }
                $out[] = [
                    'uid' => (int) $uid,
                    'from' => self::decode($h->from ?? ''),
                    'subject' => self::decode($h->subject ?? '(no subject)'),
                    'date' => isset($h->date) ? gmdate('c', strtotime($h->date) ?: time()) : null,
                    'unread' => !($h->seen ?? false),
                ];
            }
            return $out;
        } finally {
            imap_close($mbox);
            imap_errors();
        }
    }

    public static function read(int $userId, int $uid): array
    {
        $mbox = self::open($userId);
        try {
            $h = imap_fetch_overview($mbox, (string) $uid, FT_UID)[0] ?? null;
            if (!$h) {
                throw new HttpError(404, 'Message not found.');
            }
            $body = self::plainBody($mbox, $uid);
            return [
                'uid' => $uid,
                'from' => self::decode($h->from ?? ''),
                'subject' => self::decode($h->subject ?? ''),
                'date' => isset($h->date) ? gmdate('c', strtotime($h->date) ?: time()) : null,
                'body' => mb_substr($body, 0, 15000),
            ];
        } finally {
            imap_close($mbox);
            imap_errors();
        }
    }

    private static function plainBody($mbox, int $uid): string
    {
        $structure = imap_fetchstructure($mbox, $uid, FT_UID);
        $html = '';
        $walk = function ($part, string $num) use (&$walk, $mbox, $uid, &$html): ?string {
            if (!empty($part->parts)) {
                foreach ($part->parts as $i => $sub) {
                    $r = $walk($sub, $num === '' ? (string) ($i + 1) : $num . '.' . ($i + 1));
                    if ($r !== null) {
                        return $r;
                    }
                }
                return null;
            }
            $sub = strtolower($part->subtype ?? '');
            if ($part->type !== 0 || !in_array($sub, ['plain', 'html'], true)) {
                return null;
            }
            $raw = imap_fetchbody($mbox, $uid, $num === '' ? '1' : $num, FT_UID | FT_PEEK);
            $raw = match ((int) $part->encoding) { 3 => base64_decode($raw), 4 => quoted_printable_decode($raw), default => $raw };
            foreach ($part->parameters ?? [] as $p) {
                if (strtolower($p->attribute) === 'charset' && strtolower($p->value) !== 'utf-8') {
                    $raw = @mb_convert_encoding($raw, 'UTF-8', $p->value) ?: $raw;
                }
            }
            if ($sub === 'html') {
                $html = $html ?: $raw;
                return null;
            }
            return $raw;
        };
        $text = $walk($structure, '');
        if ($text === null && $html !== '') {
            $text = html_entity_decode(strip_tags(preg_replace('#<(style|script)[^>]*>.*?</\1>#is', '', $html) ?? $html));
        }
        return trim((string) $text);
    }

    private static function decode(string $s): string
    {
        return trim(iconv_mime_decode($s, ICONV_MIME_DECODE_CONTINUE_ON_ERROR, 'UTF-8') ?: $s);
    }
}
