<?php
declare(strict_types=1);

namespace Jarvis\Controllers;

use Jarvis\Ai\Assistant;
use Jarvis\Ai\Provider;
use Jarvis\Core\Audit;
use Jarvis\Core\Db;
use Jarvis\Core\HttpError;
use Jarvis\Core\Request;
use Jarvis\Core\V;
use Jarvis\Services\Settings;

final class ChatController
{
    public static function list(Request $req): array
    {
        $q = trim((string) ($req->query['q'] ?? ''));
        $rows = $q === ''
            ? Db::all('SELECT id, title, updated_at FROM conversations WHERE user_id = ? ORDER BY updated_at DESC LIMIT 100', [$req->userId()])
            : Db::all("SELECT DISTINCT c.id, c.title, c.updated_at FROM conversations c JOIN messages m ON m.conversation_id = c.id
                       WHERE c.user_id = ? AND (c.title LIKE ? ESCAPE '!' OR m.content LIKE ? ESCAPE '!') ORDER BY c.updated_at DESC LIMIT 50",
                [$req->userId(), Db::like($q), Db::like($q)]);
        return array_map(fn ($r) => ['id' => (int) $r['id'], 'title' => $r['title'], 'updated_at' => V::iso($r['updated_at'])], $rows);
    }

    public static function show(Request $req): array
    {
        $conv = self::owned($req);
        $rows = Db::all('SELECT * FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 200', [$conv['id']]);
        $pending = Db::all("SELECT id, type, params, risk FROM pending_actions WHERE conversation_id = ? AND status = 'pending' ORDER BY id", [$conv['id']]);
        return [
            'id' => (int) $conv['id'],
            'title' => $conv['title'],
            'messages' => array_map([Assistant::class, 'publicMessage'], array_reverse($rows)),
            'pending_actions' => array_map(fn ($p) => [
                'id' => (int) $p['id'], 'type' => $p['type'], 'params' => json_decode($p['params']), 'risk' => $p['risk'],
                'summary' => Assistant::summarize($p['type'], json_decode($p['params'], true) ?: []),
            ], $pending),
        ];
    }

    public static function rename(Request $req): array
    {
        $conv = self::owned($req);
        Db::exec('UPDATE conversations SET title = ? WHERE id = ?', [V::str($req->json(), 'title', 200), $conv['id']]);
        return ['ok' => true];
    }

    public static function delete(Request $req): array
    {
        $conv = self::owned($req);
        Db::exec('DELETE FROM pending_actions WHERE conversation_id = ?', [$conv['id']]);
        Db::exec('DELETE FROM messages WHERE conversation_id = ?', [$conv['id']]);
        Db::exec('DELETE FROM conversations WHERE id = ?', [$conv['id']]);
        Audit::log($req->userId(), 'conversation.deleted', ['id' => (int) $conv['id'], 'title' => $conv['title']], $req->ip);
        return ['ok' => true];
    }

    /** POST /chat  {message, conversation_id?} */
    public static function send(Request $req): array
    {
        $in = $req->json();
        $text = V::str($in, 'message', 20000);
        $convId = (int) ($in['conversation_id'] ?? 0);
        if ($convId > 0) {
            $req->params['id'] = (string) $convId;
            self::owned($req);
        } else {
            $title = mb_substr(preg_replace('/\s+/', ' ', $text) ?? $text, 0, 70);
            $convId = Db::insert('conversations', ['user_id' => $req->userId(), 'title' => $title, 'created_at' => Db::now(), 'updated_at' => Db::now()]);
        }
        $last = (int) Db::value('SELECT COALESCE(MAX(id), 0) FROM messages WHERE conversation_id = ?', [$convId]);
        $result = Assistant::userTurn($req->userId(), $convId, $text, $req->ip);
        return self::wrap($convId, $last, $result);
    }

    /** POST /conversations/{id}/actions  {results: [{id, status, output}]} */
    public static function actions(Request $req): array
    {
        $conv = self::owned($req);
        $results = $req->json()['results'] ?? null;
        if (!is_array($results)) {
            throw new HttpError(422, 'results must be a list.');
        }
        $last = (int) Db::value('SELECT COALESCE(MAX(id), 0) FROM messages WHERE conversation_id = ?', [$conv['id']]);
        return self::wrap((int) $conv['id'], $last, Assistant::actionResults($req->userId(), (int) $conv['id'], $results, $req->ip));
    }

    /** POST /conversations/{id}/relay  {message: OpenAI assistant message} */
    public static function relay(Request $req): array
    {
        $conv = self::owned($req);
        if (Settings::get($req->userId(), 'provider') !== 'local') {
            throw new HttpError(409, 'Relay is only used with the local provider.');
        }
        $msg = $req->json()['message'] ?? null;
        if (!is_array($msg)) {
            throw new HttpError(422, 'message must be an object.');
        }
        $last = (int) Db::value('SELECT COALESCE(MAX(id), 0) FROM messages WHERE conversation_id = ?', [$conv['id']]);
        return self::wrap((int) $conv['id'], $last, Assistant::relayResult($req->userId(), (int) $conv['id'], $msg, $req->ip));
    }

    public static function models(Request $req): array
    {
        $provider = V::enum($req->query, 'provider', ['anthropic', 'openai', 'gemini', 'openrouter'], 'anthropic');
        $models = Provider::make($provider, Settings::get($req->userId(), $provider . '_api_key'), '')->models();
        return ['provider' => $provider, 'models' => $models];
    }

    private static function wrap(int $convId, int $afterId, array $result): array
    {
        unset($result['message_id']);
        return ['conversation_id' => $convId, 'messages' => Assistant::newMessagesSince($convId, $afterId)] + $result;
    }

    private static function owned(Request $req): array
    {
        $conv = Db::one('SELECT * FROM conversations WHERE id = ? AND user_id = ?', [$req->intParam('id'), $req->userId()]);
        if (!$conv) {
            throw new HttpError(404, 'Conversation not found.');
        }
        return $conv;
    }
}
