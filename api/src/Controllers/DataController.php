<?php
declare(strict_types=1);

namespace Jarvis\Controllers;

use Jarvis\Core\Audit;
use Jarvis\Core\Db;
use Jarvis\Core\HttpError;
use Jarvis\Core\Request;
use Jarvis\Core\V;

/** CRUD for tasks, notes, reminders and memories (all scoped to the signed-in user). */
final class DataController
{
    // ---------------- tasks ----------------
    public static function tasks(Request $req): array
    {
        $status = V::enum($req->query, 'status', ['open', 'done', 'all'], 'all');
        $rows = Db::all('SELECT * FROM tasks WHERE user_id = ?' . ($status !== 'all' ? ' AND status = ?' : '') . " ORDER BY CASE WHEN status = 'open' THEN 0 ELSE 1 END, (due_at IS NULL), due_at, id DESC LIMIT 500",
            $status !== 'all' ? [$req->userId(), $status] : [$req->userId()]);
        return array_map([self::class, 'task'], $rows);
    }

    public static function createTask(Request $req): array
    {
        $in = $req->json();
        $id = Db::insert('tasks', [
            'user_id' => $req->userId(), 'title' => V::str($in, 'title', 300), 'notes' => V::str($in, 'notes', 5000, false),
            'priority' => V::enum($in, 'priority', ['low', 'normal', 'high'], 'normal'), 'due_at' => V::datetime($in, 'due_at'),
            'status' => 'open', 'created_at' => Db::now(),
        ]);
        return self::task(Db::one('SELECT * FROM tasks WHERE id = ?', [$id]));
    }

    public static function updateTask(Request $req): array
    {
        $id = $req->intParam('id');
        self::own('tasks', $id, $req->userId());
        $in = $req->json();
        $data = [];
        if (array_key_exists('title', $in)) $data['title'] = V::str($in, 'title', 300);
        if (array_key_exists('notes', $in)) $data['notes'] = V::str($in, 'notes', 5000, false);
        if (array_key_exists('priority', $in)) $data['priority'] = V::enum($in, 'priority', ['low', 'normal', 'high'], 'normal');
        if (array_key_exists('due_at', $in)) $data['due_at'] = V::datetime($in, 'due_at');
        if (array_key_exists('status', $in)) {
            $data['status'] = V::enum($in, 'status', ['open', 'done'], 'open');
            $data['completed_at'] = $data['status'] === 'done' ? Db::now() : null;
        }
        Db::update('tasks', $data, 'id = :id', [':id' => $id]);
        return self::task(Db::one('SELECT * FROM tasks WHERE id = ?', [$id]));
    }

    public static function deleteTask(Request $req): array
    {
        return self::remove($req, 'tasks', 'title');
    }

    private static function task(array $r): array
    {
        return ['id' => (int) $r['id'], 'title' => $r['title'], 'notes' => $r['notes'], 'status' => $r['status'], 'priority' => $r['priority'],
            'due_at' => V::iso($r['due_at']), 'created_at' => V::iso($r['created_at']), 'completed_at' => V::iso($r['completed_at'])];
    }

    // ---------------- notes ----------------
    public static function notes(Request $req): array
    {
        $q = trim((string) ($req->query['q'] ?? ''));
        $rows = $q === ''
            ? Db::all('SELECT * FROM notes WHERE user_id = ? ORDER BY pinned DESC, updated_at DESC LIMIT 500', [$req->userId()])
            : Db::all("SELECT * FROM notes WHERE user_id = ? AND (title LIKE ? ESCAPE '!' OR body LIKE ? ESCAPE '!' OR tags LIKE ? ESCAPE '!') ORDER BY pinned DESC, updated_at DESC LIMIT 200",
                [$req->userId(), Db::like($q), Db::like($q), Db::like($q)]);
        return array_map([self::class, 'note'], $rows);
    }

    public static function createNote(Request $req): array
    {
        $in = $req->json();
        $id = Db::insert('notes', [
            'user_id' => $req->userId(), 'title' => V::str($in, 'title', 200), 'body' => V::str($in, 'body', 100000, false),
            'tags' => V::str($in, 'tags', 300, false), 'pinned' => V::bool($in, 'pinned') ? 1 : 0, 'created_at' => Db::now(), 'updated_at' => Db::now(),
        ]);
        return self::note(Db::one('SELECT * FROM notes WHERE id = ?', [$id]));
    }

    public static function updateNote(Request $req): array
    {
        $id = $req->intParam('id');
        self::own('notes', $id, $req->userId());
        $in = $req->json();
        $data = ['updated_at' => Db::now()];
        if (array_key_exists('title', $in)) $data['title'] = V::str($in, 'title', 200);
        if (array_key_exists('body', $in)) $data['body'] = V::str($in, 'body', 100000, false);
        if (array_key_exists('tags', $in)) $data['tags'] = V::str($in, 'tags', 300, false);
        if (array_key_exists('pinned', $in)) $data['pinned'] = V::bool($in, 'pinned') ? 1 : 0;
        Db::update('notes', $data, 'id = :id', [':id' => $id]);
        return self::note(Db::one('SELECT * FROM notes WHERE id = ?', [$id]));
    }

    public static function deleteNote(Request $req): array
    {
        return self::remove($req, 'notes', 'title');
    }

    private static function note(array $r): array
    {
        return ['id' => (int) $r['id'], 'title' => $r['title'], 'body' => $r['body'], 'tags' => $r['tags'], 'pinned' => (bool) $r['pinned'],
            'created_at' => V::iso($r['created_at']), 'updated_at' => V::iso($r['updated_at'])];
    }

    // ---------------- reminders ----------------
    public static function reminders(Request $req): array
    {
        return array_map([self::class, 'reminder'], Db::all("SELECT * FROM reminders WHERE user_id = ? AND status <> 'dismissed' ORDER BY due_at LIMIT 300", [$req->userId()]));
    }

    /** Reminders that are due now and have not fired yet; marks them fired. */
    public static function dueReminders(Request $req): array
    {
        $rows = Db::all("SELECT * FROM reminders WHERE user_id = ? AND status = 'pending' AND due_at <= ? ORDER BY due_at", [$req->userId(), Db::now()]);
        foreach ($rows as $r) {
            Db::exec("UPDATE reminders SET status = 'fired' WHERE id = ?", [$r['id']]);
        }
        return array_map([self::class, 'reminder'], $rows);
    }

    public static function createReminder(Request $req): array
    {
        $in = $req->json();
        $id = Db::insert('reminders', ['user_id' => $req->userId(), 'text' => V::str($in, 'text', 500), 'due_at' => V::datetime($in, 'due_at', true), 'status' => 'pending', 'created_at' => Db::now()]);
        return self::reminder(Db::one('SELECT * FROM reminders WHERE id = ?', [$id]));
    }

    public static function updateReminder(Request $req): array
    {
        $id = $req->intParam('id');
        self::own('reminders', $id, $req->userId());
        $in = $req->json();
        $data = [];
        if (array_key_exists('text', $in)) $data['text'] = V::str($in, 'text', 500);
        if (array_key_exists('due_at', $in)) { $data['due_at'] = V::datetime($in, 'due_at', true); $data['status'] = 'pending'; }
        if (array_key_exists('status', $in)) $data['status'] = V::enum($in, 'status', ['pending', 'fired', 'dismissed'], 'pending');
        Db::update('reminders', $data, 'id = :id', [':id' => $id]);
        return self::reminder(Db::one('SELECT * FROM reminders WHERE id = ?', [$id]));
    }

    public static function deleteReminder(Request $req): array
    {
        return self::remove($req, 'reminders', 'text');
    }

    private static function reminder(array $r): array
    {
        return ['id' => (int) $r['id'], 'text' => $r['text'], 'due_at' => V::iso($r['due_at']), 'status' => $r['status']];
    }

    // ---------------- memories ----------------
    public static function memories(Request $req): array
    {
        return array_map(fn ($r) => ['id' => (int) $r['id'], 'content' => $r['content'], 'category' => $r['category'], 'updated_at' => V::iso($r['updated_at'])],
            Db::all('SELECT * FROM memories WHERE user_id = ? ORDER BY updated_at DESC LIMIT 1000', [$req->userId()]));
    }

    public static function createMemory(Request $req): array
    {
        $in = $req->json();
        $id = Db::insert('memories', ['user_id' => $req->userId(), 'content' => V::str($in, 'content', 1000),
            'category' => V::enum($in, 'category', ['general', 'preference', 'person', 'project', 'work'], 'general'), 'created_at' => Db::now(), 'updated_at' => Db::now()]);
        return ['id' => $id];
    }

    public static function updateMemory(Request $req): array
    {
        $id = $req->intParam('id');
        self::own('memories', $id, $req->userId());
        $in = $req->json();
        Db::update('memories', ['content' => V::str($in, 'content', 1000), 'updated_at' => Db::now()], 'id = :id', [':id' => $id]);
        return ['ok' => true];
    }

    public static function deleteMemory(Request $req): array
    {
        return self::remove($req, 'memories', 'content');
    }

    // ---------------- helpers ----------------
    private static function own(string $table, int $id, int $userId): array
    {
        $row = Db::one("SELECT * FROM $table WHERE id = ? AND user_id = ?", [$id, $userId]);
        if (!$row) {
            throw new HttpError(404, 'Not found.');
        }
        return $row;
    }

    private static function remove(Request $req, string $table, string $labelCol): array
    {
        $row = self::own($table, $req->intParam('id'), $req->userId());
        Db::exec("DELETE FROM $table WHERE id = ?", [$row['id']]);
        Audit::log($req->userId(), "$table.deleted", ['id' => (int) $row['id'], 'label' => mb_substr((string) $row[$labelCol], 0, 120)], $req->ip);
        return ['ok' => true];
    }
}
