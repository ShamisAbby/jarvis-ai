<?php
declare(strict_types=1);

namespace Jarvis\Controllers;

use Jarvis\Core\Audit;
use Jarvis\Core\Config;
use Jarvis\Core\Db;
use Jarvis\Core\HttpError;
use Jarvis\Core\RateLimiter;
use Jarvis\Core\Request;
use Jarvis\Core\Response;
use Jarvis\Core\V;
use Jarvis\Security\HttpClient;
use Jarvis\Services\Calendar;
use Jarvis\Services\Documents;
use Jarvis\Services\Mail;
use Jarvis\Services\Settings;
use Jarvis\Services\Web;

final class SystemController
{
    public static function health(Request $req): array
    {
        $db = false;
        try {
            $db = Db::value('SELECT 1') == 1;
        } catch (\Throwable) {
        }
        return ['ok' => $db, 'db' => $db, 'php' => PHP_VERSION, 'time' => gmdate('c'), 'version' => self::version()];
    }

    public static function version(): string
    {
        $f = dirname(__DIR__, 3) . '/VERSION';
        return is_file($f) ? trim((string) file_get_contents($f)) : 'dev';
    }

    // ---------- settings ----------
    public static function getSettings(Request $req): array
    {
        return Settings::public($req->userId());
    }

    public static function saveSettings(Request $req): array
    {
        $changed = Settings::save($req->userId(), $req->json());
        $secretKeys = array_keys(array_filter(Settings::SCHEMA, fn ($s) => $s[1] === 'secret'));
        Audit::log($req->userId(), 'settings.updated', [
            'keys' => array_values(array_diff($changed, $secretKeys)),
            'secrets' => array_values(array_intersect($changed, $secretKeys)),
        ], $req->ip);
        return Settings::public($req->userId());
    }

    // ---------- info widgets ----------
    public static function weather(Request $req): array
    {
        $u = $req->userId();
        return ['place' => Settings::get($u, 'location_name')]
            + Web::weather((float) Settings::get($u, 'location_lat'), (float) Settings::get($u, 'location_lon'), Settings::get($u, 'timezone'));
    }

    public static function geocode(Request $req): array
    {
        $r = Web::geocode(V::str($req->query, 'q', 100));
        if (!$r) {
            throw new HttpError(404, 'Place not found.');
        }
        return $r;
    }

    public static function search(Request $req): array
    {
        RateLimiter::hit('search:' . $req->userId(), 30, 60);
        return Web::search($req->userId(), V::str($req->query, 'q', 300));
    }

    public static function calendar(Request $req): array
    {
        return Calendar::upcoming($req->userId(), V::int($req->query, 'days', 1, 31, 7));
    }

    public static function mail(Request $req): array
    {
        RateLimiter::hit('mail:' . $req->userId(), 20, 60);
        return Mail::recent($req->userId(), V::int($req->query, 'limit', 1, 30, 15), V::bool($req->query, 'unread'));
    }

    public static function mailMessage(Request $req): array
    {
        return Mail::read($req->userId(), $req->intParam('uid'));
    }

    /** Server health, shown when no Local Agent is connected. */
    public static function serverStatus(Request $req): array
    {
        $load = function_exists('sys_getloadavg') ? (sys_getloadavg() ?: [0, 0, 0]) : [0, 0, 0];
        $mem = null;
        if (is_readable('/proc/meminfo')) {
            preg_match('/MemTotal:\s+(\d+)/', (string) file_get_contents('/proc/meminfo'), $t);
            preg_match('/MemAvailable:\s+(\d+)/', (string) file_get_contents('/proc/meminfo'), $a);
            if ($t && $a) {
                $mem = round(100 - ((int) $a[1] / (int) $t[1]) * 100, 1);
            }
        }
        $dir = Config::dataDir();
        $total = @disk_total_space($dir) ?: 0;
        $free = @disk_free_space($dir) ?: 0;
        $cpus = is_readable('/proc/cpuinfo') ? max(1, substr_count((string) file_get_contents('/proc/cpuinfo'), 'processor')) : 1;
        return [
            'source' => 'server',
            'os' => php_uname('s') . ' ' . php_uname('r'),
            'hostname' => 'Hostinger',
            'cpu' => round(min(100, $load[0] / $cpus * 100), 1),
            'memory' => $mem,
            'disk' => $total > 0 ? round(100 - $free / $total * 100, 1) : null,
            'php' => PHP_VERSION,
        ];
    }

    public static function audit(Request $req): array
    {
        $before = (int) ($req->query['before'] ?? PHP_INT_MAX);
        return array_map(fn ($r) => [
            'id' => (int) $r['id'], 'action' => $r['action'], 'detail' => json_decode($r['detail'], true), 'ip' => $r['ip'], 'created_at' => V::iso($r['created_at']),
        ], Db::all('SELECT * FROM audit_log WHERE user_id = ? AND id < ? ORDER BY id DESC LIMIT 100', [$req->userId(), $before]));
    }

    // ---------- documents ----------
    public static function files(Request $req): array
    {
        return array_map(fn ($r) => ['id' => (int) $r['id'], 'name' => $r['original_name'], 'mime' => $r['mime'], 'size' => (int) $r['size'],
            'has_text' => (bool) $r['has_text'], 'created_at' => V::iso($r['created_at'])],
            Db::all('SELECT id, original_name, mime, size, created_at, (text_content IS NOT NULL) AS has_text FROM files WHERE user_id = ? ORDER BY id DESC LIMIT 500', [$req->userId()]));
    }

    public static function upload(Request $req): array
    {
        RateLimiter::hit('upload:' . $req->userId(), 30, 3600);
        $f = $req->files['file'] ?? null;
        if (!$f || !is_array($f) || ($f['error'] ?? 1) !== UPLOAD_ERR_OK || !is_uploaded_file($f['tmp_name'])) {
            throw new HttpError(422, 'Upload failed or no file was sent.');
        }
        if ($f['size'] > 25 * 1024 * 1024) {
            throw new HttpError(413, 'Files up to 25 MB are supported.');
        }
        $name = mb_substr(basename(str_replace('\\', '/', (string) $f['name'])), 0, 200);
        $ext = strtolower(pathinfo($name, PATHINFO_EXTENSION));
        if (!isset(Documents::ALLOWED[$ext])) {
            throw new HttpError(415, 'Unsupported file type. Allowed: ' . implode(', ', array_keys(Documents::ALLOWED)));
        }
        $mime = (new \finfo(FILEINFO_MIME_TYPE))->file($f['tmp_name']) ?: 'application/octet-stream';
        $textLike = in_array($ext, ['txt', 'md', 'csv', 'json', 'html', 'htm', 'xml', 'log'], true);
        $ok = match (true) {
            $textLike => str_starts_with($mime, 'text/') || in_array($mime, ['application/json', 'application/xml', 'inode/x-empty'], true),
            $ext === 'pdf' => $mime === 'application/pdf',
            in_array($ext, ['docx', 'xlsx'], true) => in_array($mime, ['application/zip', Documents::ALLOWED[$ext], 'application/octet-stream'], true),
            default => str_starts_with($mime, 'image/'),
        };
        if (!$ok) {
            throw new HttpError(415, "The file content ($mime) does not match its extension.");
        }
        $stored = bin2hex(random_bytes(16)) . '.' . $ext;
        $dest = Config::dataDir('uploads/' . $req->userId()) . '/' . $stored;
        if (!move_uploaded_file($f['tmp_name'], $dest)) {
            throw new HttpError(500, 'Could not store the file.');
        }
        @chmod($dest, 0640);
        $text = null;
        try {
            $text = Documents::extract($dest, $ext);
        } catch (\Throwable) {
        }
        $id = Db::insert('files', ['user_id' => $req->userId(), 'original_name' => $name, 'stored_name' => $stored, 'mime' => Documents::ALLOWED[$ext],
            'size' => (int) $f['size'], 'text_content' => $text, 'created_at' => Db::now()]);
        Audit::log($req->userId(), 'file.uploaded', ['id' => $id, 'name' => $name, 'size' => (int) $f['size']], $req->ip);
        return ['id' => $id, 'name' => $name, 'chars' => $text ? mb_strlen($text) : 0];
    }

    public static function download(Request $req): Response
    {
        $row = Db::one('SELECT * FROM files WHERE id = ? AND user_id = ?', [$req->intParam('id'), $req->userId()]);
        if (!$row) {
            throw new HttpError(404, 'File not found.');
        }
        $path = Config::dataDir('uploads/' . $req->userId()) . '/' . basename($row['stored_name']);
        if (!is_file($path)) {
            throw new HttpError(404, 'File is missing from storage.');
        }
        $r = Response::raw((string) file_get_contents($path), $row['mime']);
        $r->headers['Content-Disposition'] = 'attachment; filename="' . addcslashes($row['original_name'], "\"\\") . '"';
        $r->headers['Content-Security-Policy'] = "default-src 'none'; sandbox";
        return $r;
    }

    public static function deleteFile(Request $req): array
    {
        $row = Db::one('SELECT * FROM files WHERE id = ? AND user_id = ?', [$req->intParam('id'), $req->userId()]);
        if (!$row) {
            throw new HttpError(404, 'File not found.');
        }
        @unlink(Config::dataDir('uploads/' . $req->userId()) . '/' . basename($row['stored_name']));
        Db::exec('DELETE FROM files WHERE id = ?', [$row['id']]);
        Audit::log($req->userId(), 'file.deleted', ['id' => (int) $row['id'], 'name' => $row['original_name']], $req->ip);
        return ['ok' => true];
    }

    // ---------- voice ----------
    /** Text to speech through ElevenLabs or OpenAI; the browser voice needs no server. */
    public static function speak(Request $req): Response
    {
        RateLimiter::hit('tts:' . $req->userId(), 60, 60);
        $in = $req->json();
        $text = V::str($in, 'text', 3000);
        $u = $req->userId();
        $engine = Settings::get($u, 'voice_engine');
        if ($engine === 'elevenlabs') {
            $key = Settings::get($u, 'elevenlabs_api_key');
            if ($key === '') {
                throw new HttpError(424, 'No ElevenLabs API key configured.');
            }
            $voice = preg_replace('/[^A-Za-z0-9]/', '', Settings::get($u, 'elevenlabs_voice_id')) ?: 'JBFqnCBsd6RMkjVDRZzb';
            $res = HttpClient::request('POST', "https://api.elevenlabs.io/v1/text-to-speech/$voice?output_format=mp3_44100_64",
                ['xi-api-key' => $key, 'Content-Type' => 'application/json', 'Accept' => 'audio/mpeg'],
                (string) json_encode(['text' => $text, 'model_id' => 'eleven_flash_v2_5']), 60, 10_000_000, true);
        } elseif ($engine === 'openai') {
            $key = Settings::get($u, 'openai_api_key');
            if ($key === '') {
                throw new HttpError(424, 'No OpenAI API key configured.');
            }
            $res = HttpClient::request('POST', 'https://api.openai.com/v1/audio/speech',
                ['Authorization' => 'Bearer ' . $key, 'Content-Type' => 'application/json'],
                (string) json_encode(['model' => 'gpt-4o-mini-tts', 'voice' => Settings::get($u, 'voice_name') ?: 'onyx', 'input' => $text, 'response_format' => 'mp3']), 60, 10_000_000, true);
        } else {
            throw new HttpError(409, 'The browser voice is selected; no server speech needed.');
        }
        if ($res['status'] !== 200) {
            throw new HttpError(502, 'Speech service error (' . $res['status'] . '): ' . mb_substr($res['body'], 0, 200));
        }
        return Response::raw($res['body'], 'audio/mpeg');
    }

    /** Speech to text for browsers without the Web Speech API. */
    public static function transcribe(Request $req): array
    {
        RateLimiter::hit('stt:' . $req->userId(), 60, 60);
        $f = $req->files['audio'] ?? null;
        if (!$f || ($f['error'] ?? 1) !== UPLOAD_ERR_OK || $f['size'] > 15 * 1024 * 1024) {
            throw new HttpError(422, 'No audio received (max 15 MB).');
        }
        $u = $req->userId();
        $lang = substr(Settings::get($u, 'speech_lang'), 0, 2);
        if (($key = Settings::get($u, 'openai_api_key')) !== '') {
            $url = 'https://api.openai.com/v1/audio/transcriptions';
            $fields = ['model' => 'whisper-1', 'language' => $lang, 'file' => new \CURLFile($f['tmp_name'], 'audio/webm', 'speech.webm')];
            $headers = ['Authorization: Bearer ' . $key];
        } elseif (($key = Settings::get($u, 'elevenlabs_api_key')) !== '') {
            $url = 'https://api.elevenlabs.io/v1/speech-to-text';
            $fields = ['model_id' => 'scribe_v1', 'file' => new \CURLFile($f['tmp_name'], 'audio/webm', 'speech.webm')];
            $headers = ['xi-api-key: ' . $key];
        } else {
            throw new HttpError(424, 'Server transcription needs an OpenAI or ElevenLabs key. Chrome, Edge and Safari can transcribe without one.');
        }
        $ch = curl_init($url);
        curl_setopt_array($ch, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => $fields, CURLOPT_HTTPHEADER => $headers, CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 60]);
        $body = (string) curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        curl_close($ch);
        $data = json_decode($body, true);
        if ($status !== 200 || !isset($data['text'])) {
            throw new HttpError(502, 'Transcription failed (' . $status . ').');
        }
        return ['text' => trim((string) $data['text'])];
    }
}
