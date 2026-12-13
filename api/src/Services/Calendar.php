<?php
declare(strict_types=1);

namespace Jarvis\Services;

use Jarvis\Core\HttpError;
use Jarvis\Security\HttpClient;

/**
 * Read-only calendar from private iCal (.ics) URLs — Google Calendar,
 * iCloud and Outlook all provide one. Supports single events plus
 * DAILY/WEEKLY/MONTHLY/YEARLY RRULEs with COUNT/UNTIL/INTERVAL/BYDAY(weekly).
 */
final class Calendar
{
    public static function upcoming(int $userId, int $days = 7, ?string $tz = null): array
    {
        $urls = array_filter(array_map('trim', preg_split('/[\s,]+/', Settings::get($userId, 'calendar_ics_urls')) ?: []));
        if (!$urls) {
            return ['configured' => false, 'events' => []];
        }
        $tz = new \DateTimeZone($tz ?: Settings::get($userId, 'timezone'));
        $from = new \DateTimeImmutable('now', $tz);
        $from = $from->setTime(0, 0);
        $to = $from->modify("+$days days");
        $events = [];
        foreach ($urls as $url) {
            $url = preg_replace('#^webcal://#i', 'https://', $url);
            $ics = Cache::get('ics_' . $url, 300);
            if ($ics === null) {
                $res = HttpClient::request('GET', $url, [], null, 20, 5_000_000);
                if ($res['status'] !== 200) {
                    throw new HttpError(502, 'A calendar feed returned HTTP ' . $res['status'] . '.');
                }
                $ics = $res['body'];
                Cache::put('ics_' . $url, $ics);
            }
            $events = array_merge($events, self::parse((string) $ics, $from, $to, $tz));
        }
        usort($events, fn ($a, $b) => strcmp($a['start'], $b['start']));
        return ['configured' => true, 'events' => array_slice($events, 0, 100)];
    }

    public static function parse(string $ics, \DateTimeImmutable $from, \DateTimeImmutable $to, \DateTimeZone $tz): array
    {
        $ics = preg_replace("/\r?\n[ \t]/", '', $ics) ?? $ics; // unfold lines
        preg_match_all('/BEGIN:VEVENT(.*?)END:VEVENT/s', $ics, $blocks);
        $out = [];
        foreach ($blocks[1] as $block) {
            $props = [];
            foreach (preg_split("/\r?\n/", trim($block)) as $line) {
                if (!str_contains($line, ':')) {
                    continue;
                }
                [$left, $value] = explode(':', $line, 2);
                $parts = explode(';', $left);
                $name = strtoupper(array_shift($parts));
                $params = [];
                foreach ($parts as $p) {
                    if (str_contains($p, '=')) {
                        [$pk, $pv] = explode('=', $p, 2);
                        $params[strtoupper($pk)] = trim($pv, '"');
                    }
                }
                $props[$name] ??= ['value' => $value, 'params' => $params];
            }
            if (!isset($props['DTSTART'])) {
                continue;
            }
            $allDay = ($props['DTSTART']['params']['VALUE'] ?? '') === 'DATE' || strlen($props['DTSTART']['value']) === 8;
            $start = self::date($props['DTSTART'], $tz);
            $end = isset($props['DTEND']) ? self::date($props['DTEND'], $tz) : $start->modify($allDay ? '+1 day' : '+1 hour');
            if (!$start) {
                continue;
            }
            $duration = $end->getTimestamp() - $start->getTimestamp();
            $summary = self::unescape($props['SUMMARY']['value'] ?? '(no title)');
            $location = self::unescape($props['LOCATION']['value'] ?? '');
            foreach (self::occurrences($start, $props['RRULE']['value'] ?? null, $from, $to) as $occ) {
                $out[] = [
                    'title' => $summary,
                    'location' => $location,
                    'all_day' => $allDay,
                    'start' => $occ->format('c'),
                    'end' => $occ->modify("+$duration seconds")->format('c'),
                ];
            }
        }
        return $out;
    }

    private static function occurrences(\DateTimeImmutable $start, ?string $rrule, \DateTimeImmutable $from, \DateTimeImmutable $to): array
    {
        if (!$rrule) {
            return ($start >= $from && $start < $to) ? [$start] : [];
        }
        $r = [];
        foreach (explode(';', $rrule) as $kv) {
            if (str_contains($kv, '=')) {
                [$k, $v] = explode('=', $kv, 2);
                $r[strtoupper($k)] = $v;
            }
        }
        $freq = ['DAILY' => 'day', 'WEEKLY' => 'week', 'MONTHLY' => 'month', 'YEARLY' => 'year'][$r['FREQ'] ?? ''] ?? null;
        if (!$freq) {
            return ($start >= $from && $start < $to) ? [$start] : [];
        }
        $interval = max(1, (int) ($r['INTERVAL'] ?? 1));
        $count = isset($r['COUNT']) ? (int) $r['COUNT'] : PHP_INT_MAX;
        $until = isset($r['UNTIL']) ? new \DateTimeImmutable(substr($r['UNTIL'], 0, 8)) : null;
        $byDay = ($freq === 'week' && isset($r['BYDAY'])) ? explode(',', $r['BYDAY']) : null;
        $map = ['MO' => 1, 'TU' => 2, 'WE' => 3, 'TH' => 4, 'FR' => 5, 'SA' => 6, 'SU' => 7];
        $out = [];
        $n = 0;
        for ($i = 0, $cur = $start; $i < 2000 && $n < $count; $i++) {
            $candidates = [$cur];
            if ($byDay) {
                $weekStart = $cur->modify('-' . ((int) $cur->format('N') - 1) . ' days');
                $candidates = [];
                foreach ($byDay as $d) {
                    $dow = $map[substr($d, -2)] ?? null;
                    if ($dow) {
                        $c = $weekStart->modify('+' . ($dow - 1) . ' days');
                        if ($c >= $start) {
                            $candidates[] = $c;
                        }
                    }
                }
                sort($candidates);
            }
            foreach ($candidates as $c) {
                if (($until && $c > $until->modify('+1 day')) || $c >= $to || $n >= $count) {
                    return $out;
                }
                $n++;
                if ($c >= $from) {
                    $out[] = $c;
                }
            }
            $cur = $cur->modify("+$interval $freq");
        }
        return $out;
    }

    private static function date(array $prop, \DateTimeZone $tz): ?\DateTimeImmutable
    {
        $v = $prop['value'];
        try {
            if (strlen($v) === 8) {
                return new \DateTimeImmutable($v, $tz);
            }
            if (str_ends_with($v, 'Z')) {
                return (new \DateTimeImmutable($v))->setTimezone($tz);
            }
            $zone = isset($prop['params']['TZID']) ? new \DateTimeZone($prop['params']['TZID']) : $tz;
            return (new \DateTimeImmutable($v, $zone))->setTimezone($tz);
        } catch (\Throwable) {
            return null;
        }
    }

    private static function unescape(string $s): string
    {
        return strtr($s, ['\\n' => "\n", '\\N' => "\n", '\\,' => ',', '\\;' => ';', '\\\\' => '\\']);
    }
}
