<?php
declare(strict_types=1);

namespace Jarvis\Ai;

use Jarvis\Core\Db;
use Jarvis\Core\HttpError;
use Jarvis\Core\V;
use Jarvis\Security\InjectionScanner;
use Jarvis\Services\Calendar;
use Jarvis\Services\Mail;
use Jarvis\Services\Settings;
use Jarvis\Services\Web;

/**
 * Every capability the model can use.
 *
 *   where = server  → runs here, in PHP, immediately.
 *   where = client  → runs on the user's computer through the Local Agent.
 *                     Never executed by the server: it is returned to the
 *                     browser as a proposed action. risk decides what happens:
 *                       low    — runs automatically (read-only lookups)
 *                       medium — needs the user's click in the UI
 *                       high   — needs the click AND a native confirmation
 *                                dialog on the computer (enforced by the agent)
 *
 * The model never gets a tool that deletes data or sends messages.
 */
final class Tools
{
    public static function definitions(): array
    {
        $s = fn (array $props, array $required = []) => ['type' => 'object', 'properties' => (object) $props] + ($required ? ['required' => $required] : []);
        $str = fn (string $d) => ['type' => 'string', 'description' => $d];
        $int = fn (string $d) => ['type' => 'integer', 'description' => $d];

        return [
            // ---------- productivity (server) ----------
            ['name' => 'create_task', 'where' => 'server', 'description' => 'Add a task to the user\'s task list.',
                'parameters' => $s(['title' => $str('Task title'), 'notes' => $str('Optional details'), 'due_at' => $str('Optional due date/time, ISO 8601 with offset'), 'priority' => ['type' => 'string', 'enum' => ['low', 'normal', 'high']]], ['title'])],
            ['name' => 'list_tasks', 'where' => 'server', 'description' => 'List the user\'s tasks.',
                'parameters' => $s(['status' => ['type' => 'string', 'enum' => ['open', 'done', 'all']]])],
            ['name' => 'complete_task', 'where' => 'server', 'description' => 'Mark a task as done by its id.',
                'parameters' => $s(['id' => $int('Task id')], ['id'])],
            ['name' => 'create_note', 'where' => 'server', 'description' => 'Save a note.',
                'parameters' => $s(['title' => $str('Short title'), 'body' => $str('Note content (markdown allowed)'), 'tags' => $str('Comma-separated tags')], ['title', 'body'])],
            ['name' => 'search_notes', 'where' => 'server', 'description' => 'Search the user\'s notes by keyword. Empty query lists recent notes.',
                'parameters' => $s(['query' => $str('Keyword')])],
            ['name' => 'create_reminder', 'where' => 'server', 'description' => 'Set a reminder. Jarvis will notify and speak it at the time.',
                'parameters' => $s(['text' => $str('What to remind'), 'due_at' => $str('When, ISO 8601 with the user\'s UTC offset')], ['text', 'due_at'])],
            ['name' => 'list_reminders', 'where' => 'server', 'description' => 'List upcoming reminders.', 'parameters' => $s([])],
            ['name' => 'remember', 'where' => 'server', 'description' => 'Store a durable fact or preference about the user in long-term memory. Use when the user tells you something worth remembering.',
                'parameters' => $s(['content' => $str('The fact, phrased in third person'), 'category' => ['type' => 'string', 'enum' => ['general', 'preference', 'person', 'project', 'work']]], ['content'])],
            ['name' => 'recall', 'where' => 'server', 'description' => 'Search long-term memory.', 'parameters' => $s(['query' => $str('Keyword')], ['query'])],
            ['name' => 'daily_briefing', 'where' => 'server', 'description' => 'Gather today\'s tasks, reminders, calendar and weather to plan the user\'s day.', 'parameters' => $s([])],
            ['name' => 'list_documents', 'where' => 'server', 'description' => 'List documents the user uploaded to Jarvis.', 'parameters' => $s([])],
            ['name' => 'read_document', 'where' => 'server', 'description' => 'Read the text of an uploaded document by id.',
                'parameters' => $s(['id' => $int('Document id'), 'offset' => $int('Character offset for long documents')], ['id'])],
            // ---------- information (server) ----------
            ['name' => 'web_search', 'where' => 'server', 'description' => 'Search the web for current information.', 'parameters' => $s(['query' => $str('Search query')], ['query'])],
            ['name' => 'read_webpage', 'where' => 'server', 'description' => 'Read the text of a public web page.', 'parameters' => $s(['url' => $str('http(s) URL')], ['url'])],
            ['name' => 'get_weather', 'where' => 'server', 'description' => 'Current weather and 4-day forecast. Omit place for the user\'s home location.', 'parameters' => $s(['place' => $str('City name')])],
            ['name' => 'world_time', 'where' => 'server', 'description' => 'Current time in a time zone or city.', 'parameters' => $s(['timezone' => $str('IANA zone, e.g. Asia/Tokyo')], ['timezone'])],
            ['name' => 'calendar_events', 'where' => 'server', 'description' => 'Upcoming calendar events.', 'parameters' => $s(['days' => $int('How many days ahead (1-31)')])],
            ['name' => 'check_email', 'where' => 'server', 'description' => 'List recent emails (read-only).', 'parameters' => $s(['unread_only' => ['type' => 'boolean'], 'limit' => $int('1-25')])],
            ['name' => 'read_email', 'where' => 'server', 'description' => 'Read one email by uid (read-only). You may draft a reply in your answer, but you cannot send email.', 'parameters' => $s(['uid' => $int('Message uid')], ['uid'])],
            // ---------- computer (client, via Local Agent) ----------
            ['name' => 'system_info', 'where' => 'client', 'risk' => 'low', 'description' => 'Get CPU, memory, disk, battery, network and uptime of the user\'s computer.', 'parameters' => $s([])],
            ['name' => 'search_files', 'where' => 'client', 'risk' => 'low', 'description' => 'Search file names in the user\'s allowed folders on their computer.', 'parameters' => $s(['query' => $str('Part of a file name'), 'limit' => $int('Max results')], ['query'])],
            ['name' => 'open_app', 'where' => 'client', 'risk' => 'medium', 'description' => 'Open an application on the user\'s computer (e.g. "Safari", "Music", "Visual Studio Code").', 'parameters' => $s(['name' => $str('Application name')], ['name'])],
            ['name' => 'open_url', 'where' => 'client', 'risk' => 'medium', 'description' => 'Open a URL in the user\'s default browser.', 'parameters' => $s(['url' => $str('http(s) URL')], ['url'])],
            ['name' => 'open_file', 'where' => 'client', 'risk' => 'medium', 'description' => 'Open a file or folder (by absolute path from search_files) with its default app.', 'parameters' => $s(['path' => $str('Absolute path')], ['path'])],
            ['name' => 'media_control', 'where' => 'client', 'risk' => 'medium', 'description' => 'Control music playback.', 'parameters' => $s(['action' => ['type' => 'string', 'enum' => ['play', 'pause', 'next', 'previous']]], ['action'])],
            ['name' => 'run_script', 'where' => 'client', 'risk' => 'high', 'description' => 'Run one of the user\'s pre-approved scripts by name (list them with list_scripts).', 'parameters' => $s(['name' => $str('Script name')], ['name'])],
            ['name' => 'list_scripts', 'where' => 'client', 'risk' => 'low', 'description' => 'List the pre-approved scripts available on the computer.', 'parameters' => $s([])],
            ['name' => 'run_command', 'where' => 'client', 'risk' => 'high', 'description' => 'Run a shell command on the user\'s computer. Only if the agent allows it; dangerous commands are refused. Prefer other tools.', 'parameters' => $s(['command' => $str('Command line'), 'cwd' => $str('Working directory (optional)')], ['command'])],
            ['name' => 'find_contact', 'where' => 'client', 'risk' => 'medium', 'description' => 'Look up a person in the Mac Contacts app by name; returns their phone numbers.', 'parameters' => $s(['name' => $str('Full or partial name')], ['name'])],
            ['name' => 'whatsapp_send', 'where' => 'client', 'risk' => 'high', 'description' => 'Send a WhatsApp message from the user\'s Mac. Give a contact name (looked up in Contacts) or a phone number. The user sees the exact recipient and text and must confirm. Write the message exactly as the user wants it sent; if the user only gave the gist, compose it in their voice and keep it short.', 'parameters' => $s(['to' => $str('Contact name as saved in Contacts, or a phone number'), 'phone' => $str('Phone number if known (optional)'), 'message' => $str('The exact message text to send')], ['to', 'message'])],
            ['name' => 'quit_app', 'where' => 'client', 'risk' => 'medium', 'description' => 'Quit (close) an application on the Mac.', 'parameters' => $s(['name' => $str('Application name')], ['name'])],
            ['name' => 'type_text', 'where' => 'client', 'risk' => 'high', 'description' => 'Type text into whatever app is in front on the Mac (e.g. after opening an app).', 'parameters' => $s(['text' => $str('Text to type')], ['text'])],
            ['name' => 'press_keys', 'where' => 'client', 'risk' => 'high', 'description' => 'Press one keyboard shortcut in the front app, e.g. "cmd+t", "cmd+n", "return", "escape".', 'parameters' => $s(['keys' => $str('Shortcut like cmd+shift+n or return')], ['keys'])],
            ['name' => 'run_applescript', 'where' => 'client', 'risk' => 'high', 'description' => 'Run an AppleScript on the Mac to control apps in ways the other tools cannot (only if the user enabled it). Prefer the dedicated tools.', 'parameters' => $s(['script' => $str('AppleScript source'), 'purpose' => $str('One line: what it does')], ['script', 'purpose'])],
            ['name' => 'power', 'where' => 'client', 'risk' => 'high', 'description' => 'Lock, sleep, restart or shut down the computer.', 'parameters' => $s(['action' => ['type' => 'string', 'enum' => ['lock', 'sleep', 'restart', 'shutdown']]], ['action'])],
        ];
    }

    public static function forModel(): array
    {
        return array_map(fn ($t) => ['name' => $t['name'], 'description' => $t['description'], 'parameters' => $t['parameters']], self::definitions());
    }

    public static function find(string $name): ?array
    {
        foreach (self::definitions() as $t) {
            if ($t['name'] === $name) {
                return $t;
            }
        }
        return null;
    }

    /** Run a server tool. Returns a string for the model. */
    public static function run(int $userId, string $name, array $args): string
    {
        try {
            $result = self::dispatch($userId, $name, $args);
        } catch (HttpError $e) {
            return json_encode(['error' => $e->getMessage()]);
        } catch (\Throwable $e) {
            return json_encode(['error' => 'Tool failed: ' . $e->getMessage()]);
        }
        return is_string($result) ? $result : (string) json_encode($result, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }

    private static function dispatch(int $u, string $name, array $a): mixed
    {
        $now = Db::now();
        switch ($name) {
            case 'create_task':
                $id = Db::insert('tasks', [
                    'user_id' => $u, 'title' => V::str($a, 'title', 300), 'notes' => V::str($a, 'notes', 5000, false),
                    'priority' => V::enum($a, 'priority', ['low', 'normal', 'high'], 'normal'),
                    'due_at' => V::datetime($a, 'due_at'), 'status' => 'open', 'created_at' => $now,
                ]);
                return ['ok' => true, 'task_id' => $id];
            case 'list_tasks':
                $status = V::enum($a, 'status', ['open', 'done', 'all'], 'open');
                $rows = Db::all('SELECT id, title, status, priority, due_at FROM tasks WHERE user_id = ?' . ($status !== 'all' ? ' AND status = ?' : '') . ' ORDER BY (due_at IS NULL), due_at, id DESC LIMIT 50', $status !== 'all' ? [$u, $status] : [$u]);
                return array_map(fn ($r) => ['due_at' => V::iso($r['due_at'])] + $r, $rows);
            case 'complete_task':
                $n = Db::exec("UPDATE tasks SET status = 'done', completed_at = ? WHERE id = ? AND user_id = ?", [$now, (int) ($a['id'] ?? 0), $u]);
                return $n ? ['ok' => true] : ['error' => 'No such task.'];
            case 'create_note':
                $id = Db::insert('notes', [
                    'user_id' => $u, 'title' => V::str($a, 'title', 200), 'body' => V::str($a, 'body', 100000),
                    'tags' => V::str($a, 'tags', 300, false), 'pinned' => 0, 'created_at' => $now, 'updated_at' => $now,
                ]);
                return ['ok' => true, 'note_id' => $id];
            case 'search_notes':
                $q = V::str($a, 'query', 200, false);
                $rows = $q === ''
                    ? Db::all('SELECT id, title, body, tags, updated_at FROM notes WHERE user_id = ? ORDER BY updated_at DESC LIMIT 10', [$u])
                    : Db::all("SELECT id, title, body, tags, updated_at FROM notes WHERE user_id = ? AND (title LIKE ? ESCAPE '!' OR body LIKE ? ESCAPE '!' OR tags LIKE ? ESCAPE '!') ORDER BY updated_at DESC LIMIT 10", [$u, Db::like($q), Db::like($q), Db::like($q)]);
                return array_map(fn ($r) => ['body' => mb_substr($r['body'], 0, 1500)] + $r, $rows);
            case 'create_reminder':
                $due = V::datetime($a, 'due_at', true);
                $id = Db::insert('reminders', ['user_id' => $u, 'text' => V::str($a, 'text', 500), 'due_at' => $due, 'status' => 'pending', 'created_at' => $now]);
                return ['ok' => true, 'reminder_id' => $id, 'due_at_utc' => V::iso($due)];
            case 'list_reminders':
                return array_map(fn ($r) => ['due_at' => V::iso($r['due_at'])] + $r, Db::all("SELECT id, text, due_at FROM reminders WHERE user_id = ? AND status = 'pending' ORDER BY due_at LIMIT 30", [$u]));
            case 'remember':
                $content = V::str($a, 'content', 1000);
                $dup = Db::value('SELECT id FROM memories WHERE user_id = ? AND content = ?', [$u, $content]);
                if ($dup) {
                    return ['ok' => true, 'note' => 'Already remembered.'];
                }
                $id = Db::insert('memories', ['user_id' => $u, 'content' => $content, 'category' => V::enum($a, 'category', ['general', 'preference', 'person', 'project', 'work'], 'general'), 'created_at' => $now, 'updated_at' => $now]);
                return ['ok' => true, 'memory_id' => $id];
            case 'recall':
                $q = V::str($a, 'query', 200);
                $words = array_slice(array_filter(preg_split('/\s+/', $q) ?: [], fn ($w) => mb_strlen($w) > 2), 0, 5) ?: [$q];
                $where = implode(' OR ', array_fill(0, count($words), "content LIKE ? ESCAPE '!'"));
                return Db::all("SELECT id, content, category FROM memories WHERE user_id = ? AND ($where) ORDER BY updated_at DESC LIMIT 20", array_merge([$u], array_map([Db::class, 'like'], $words)));
            case 'daily_briefing':
                $tz = new \DateTimeZone(Settings::get($u, 'timezone'));
                $endOfDay = (new \DateTimeImmutable('tomorrow', $tz))->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d H:i:s');
                $out = [
                    'local_time' => (new \DateTimeImmutable('now', $tz))->format('l, j F Y H:i'),
                    'tasks_due_today_or_overdue' => Db::all("SELECT id, title, priority, due_at FROM tasks WHERE user_id = ? AND status = 'open' AND due_at IS NOT NULL AND due_at < ? ORDER BY due_at", [$u, $endOfDay]),
                    'other_open_tasks' => Db::all("SELECT id, title, priority FROM tasks WHERE user_id = ? AND status = 'open' AND due_at IS NULL ORDER BY id DESC LIMIT 15", [$u]),
                    'reminders_today' => Db::all("SELECT text, due_at FROM reminders WHERE user_id = ? AND status = 'pending' AND due_at < ? ORDER BY due_at", [$u, $endOfDay]),
                ];
                try {
                    $out['calendar'] = Calendar::upcoming($u, 1);
                } catch (\Throwable $e) {
                    $out['calendar'] = ['error' => $e->getMessage()];
                }
                try {
                    $out['weather'] = Web::weather((float) Settings::get($u, 'location_lat'), (float) Settings::get($u, 'location_lon'), Settings::get($u, 'timezone')) + ['place' => Settings::get($u, 'location_name')];
                } catch (\Throwable $e) {
                    $out['weather'] = ['error' => $e->getMessage()];
                }
                return $out;
            case 'list_documents':
                return Db::all('SELECT id, original_name, mime, size, created_at FROM files WHERE user_id = ? ORDER BY id DESC LIMIT 50', [$u]);
            case 'read_document':
                $row = Db::one('SELECT original_name, text_content FROM files WHERE id = ? AND user_id = ?', [(int) ($a['id'] ?? 0), $u]);
                if (!$row) {
                    return ['error' => 'No such document.'];
                }
                $offset = max(0, (int) ($a['offset'] ?? 0));
                $text = (string) $row['text_content'];
                $chunk = mb_substr($text, $offset, 15000);
                return InjectionScanner::wrap('document:' . $row['original_name'], $chunk)
                    . (mb_strlen($text) > $offset + 15000 ? "\n[More text available: call read_document with offset " . ($offset + 15000) . ']' : '');
            case 'web_search':
                $r = Web::search($u, V::str($a, 'query', 300));
                return InjectionScanner::wrap('web_search', (string) json_encode($r, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
            case 'read_webpage':
                $r = Web::readPage(V::str($a, 'url', 2000));
                return InjectionScanner::wrap($r['url'], "Title: {$r['title']}\n\n{$r['text']}" . ($r['truncated'] ? "\n[truncated]" : ''));
            case 'get_weather':
                $place = V::str($a, 'place', 100, false);
                if ($place !== '') {
                    $g = Web::geocode($place);
                    if (!$g) {
                        return ['error' => "Could not find '$place'."];
                    }
                    return ['place' => $g['name']] + Web::weather((float) $g['lat'], (float) $g['lon'], $g['timezone']);
                }
                return ['place' => Settings::get($u, 'location_name')] + Web::weather((float) Settings::get($u, 'location_lat'), (float) Settings::get($u, 'location_lon'), Settings::get($u, 'timezone'));
            case 'world_time':
                $tzName = V::str($a, 'timezone', 64);
                if (!in_array($tzName, \DateTimeZone::listIdentifiers(), true)) {
                    return ['error' => 'Unknown time zone. Use an IANA name like Europe/London.'];
                }
                return ['timezone' => $tzName, 'time' => (new \DateTimeImmutable('now', new \DateTimeZone($tzName)))->format('l, j F Y H:i')];
            case 'calendar_events':
                return Calendar::upcoming($u, V::int($a, 'days', 1, 31, 7));
            case 'check_email':
                $mails = Mail::recent($u, V::int($a, 'limit', 1, 25, 10), V::bool($a, 'unread_only'));
                return InjectionScanner::wrap('email_list', (string) json_encode($mails, JSON_UNESCAPED_UNICODE));
            case 'read_email':
                $m = Mail::read($u, (int) ($a['uid'] ?? 0));
                return InjectionScanner::wrap('email from ' . $m['from'], "Subject: {$m['subject']}\nDate: {$m['date']}\n\n{$m['body']}");
        }
        return ['error' => "Unknown tool '$name'."];
    }
}
