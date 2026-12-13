<?php
declare(strict_types=1);

namespace Jarvis\Services;

use Jarvis\Core\HttpError;

/** Text extraction for uploaded documents: txt/md/csv/json/html/docx/xlsx/pdf. */
final class Documents
{
    public const ALLOWED = [
        'txt' => 'text/plain', 'md' => 'text/markdown', 'csv' => 'text/csv', 'json' => 'application/json',
        'html' => 'text/html', 'htm' => 'text/html', 'xml' => 'application/xml', 'log' => 'text/plain',
        'pdf' => 'application/pdf',
        'docx' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'xlsx' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'png' => 'image/png', 'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'webp' => 'image/webp',
    ];

    public static function extract(string $path, string $ext): ?string
    {
        $text = match ($ext) {
            'txt', 'md', 'csv', 'json', 'xml', 'log' => (string) file_get_contents($path),
            'html', 'htm' => html_entity_decode(strip_tags(preg_replace('#<(script|style)[^>]*>.*?</\1>#is', '', (string) file_get_contents($path)) ?? '')),
            'docx' => self::docx($path),
            'xlsx' => self::xlsx($path),
            'pdf' => self::pdf($path),
            default => null,
        };
        if ($text === null) {
            return null;
        }
        if (!mb_check_encoding($text, 'UTF-8')) {
            $text = mb_convert_encoding($text, 'UTF-8', 'Windows-1252');
        }
        return mb_substr(trim(preg_replace("/\n{3,}/", "\n\n", $text) ?? $text), 0, 400000);
    }

    private static function docx(string $path): string
    {
        $zip = new \ZipArchive();
        if ($zip->open($path) !== true) {
            throw new HttpError(422, 'Could not open the Word document.');
        }
        $xml = (string) $zip->getFromName('word/document.xml');
        $zip->close();
        $xml = preg_replace(['#</w:p>#', '#<w:tab/>#', '#<w:br/>#'], ["\n", "\t", "\n"], $xml) ?? $xml;
        return html_entity_decode(strip_tags($xml), ENT_QUOTES | ENT_XML1);
    }

    private static function xlsx(string $path): string
    {
        $zip = new \ZipArchive();
        if ($zip->open($path) !== true) {
            throw new HttpError(422, 'Could not open the spreadsheet.');
        }
        $shared = [];
        if (($s = $zip->getFromName('xl/sharedStrings.xml')) !== false) {
            preg_match_all('#<si>(.*?)</si>#s', $s, $m);
            $shared = array_map(fn ($x) => html_entity_decode(strip_tags($x), ENT_QUOTES | ENT_XML1), $m[1]);
        }
        $out = [];
        for ($i = 1; $i <= 20 && ($sheet = $zip->getFromName("xl/worksheets/sheet$i.xml")) !== false; $i++) {
            $out[] = "# Sheet $i";
            preg_match_all('#<row[^>]*>(.*?)</row>#s', $sheet, $rows);
            foreach (array_slice($rows[1], 0, 2000) as $row) {
                preg_match_all('#<c([^>]*)>(?:.*?<v>(.*?)</v>)?.*?</c>#s', $row, $cells, PREG_SET_ORDER);
                $vals = [];
                foreach ($cells as $c) {
                    $v = $c[2] ?? '';
                    $vals[] = str_contains($c[1], 't="s"') ? ($shared[(int) $v] ?? '') : $v;
                }
                $out[] = implode("\t", $vals);
            }
        }
        $zip->close();
        return implode("\n", $out);
    }

    /** Basic PDF text extraction (Flate streams, Tj/TJ operators). Scanned PDFs yield nothing. */
    private static function pdf(string $path): string
    {
        $data = (string) file_get_contents($path);
        $text = [];
        if (preg_match_all('#stream\r?\n(.*?)\r?\nendstream#s', $data, $streams)) {
            foreach ($streams[1] as $s) {
                $d = @gzuncompress($s);
                if ($d === false) {
                    $d = @gzinflate(substr($s, 2));
                }
                if ($d === false) {
                    $d = $s;
                }
                if (!preg_match('/\b(Tj|TJ)\b/', $d)) {
                    continue;
                }
                preg_match_all('/\[(.*?)\]\s*TJ|\((.*?)(?<!\\\\)\)\s*Tj|(T\*|Td|TD|ET)/s', $d, $ops, PREG_SET_ORDER);
                $line = '';
                foreach ($ops as $op) {
                    if (!empty($op[3])) {
                        $text[] = $line;
                        $line = '';
                    } elseif ($op[1] !== '') {
                        preg_match_all('/\((.*?)(?<!\\\\)\)/s', $op[1], $parts);
                        $line .= implode('', array_map([self::class, 'pdfString'], $parts[1]));
                    } else {
                        $line .= self::pdfString($op[2]);
                    }
                }
                $text[] = $line;
            }
        }
        $joined = trim(implode("\n", array_filter($text, fn ($l) => trim($l) !== '')));
        return $joined !== '' ? $joined : '[No extractable text found — this PDF may be scanned images.]';
    }

    private static function pdfString(string $s): string
    {
        return strtr(preg_replace_callback('/\\\\([0-7]{1,3})/', fn ($m) => chr(octdec($m[1])), $s) ?? $s, ['\\(' => '(', '\\)' => ')', '\\n' => "\n", '\\\\' => '\\']);
    }
}
