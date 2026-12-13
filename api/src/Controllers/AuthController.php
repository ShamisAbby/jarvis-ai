<?php
declare(strict_types=1);

namespace Jarvis\Controllers;

use Jarvis\Core\Audit;
use Jarvis\Core\Auth;
use Jarvis\Core\Config;
use Jarvis\Core\Db;
use Jarvis\Core\HttpError;
use Jarvis\Core\Request;
use Jarvis\Core\Response;
use Jarvis\Core\V;

final class AuthController
{
    public static function status(Request $req): array
    {
        $signedIn = false;
        $user = null;
        $csrf = null;
        try {
            Auth::require($req);
            $signedIn = true;
            $user = $req->user;
            $csrf = $req->session['csrf_token'];
        } catch (HttpError) {
        }
        return [
            'configured' => true,
            'needs_setup' => Auth::userCount() === 0,
            'signed_in' => $signedIn,
            'user' => $user,
            'csrf' => $csrf,
        ];
    }

    /** First-run: create the owner account. Requires SETUP_TOKEN from the server config. */
    public static function setup(Request $req): Response
    {
        if (Auth::userCount() > 0) {
            throw new HttpError(409, 'Jarvis is already set up.');
        }
        $in = $req->json();
        $expected = Config::get('SETUP_TOKEN');
        if ($expected === '' || !hash_equals($expected, V::str($in, 'setup_token', 200))) {
            throw new HttpError(403, 'Invalid setup token.');
        }
        $username = strtolower(V::str($in, 'username', 64));
        if (!preg_match('/^[a-z0-9._-]{3,64}$/', $username)) {
            throw new HttpError(422, 'Username: 3-64 characters, letters, numbers, dot, dash or underscore.');
        }
        $id = Auth::createUser($username, V::str($in, 'password', 200), V::str($in, 'display_name', 100));
        Audit::log($id, 'auth.setup', [], $req->ip);
        return self::loginResponse(Auth::login($username, (string) $in['password'], $req));
    }

    public static function login(Request $req): Response
    {
        $in = $req->json();
        return self::loginResponse(Auth::login(strtolower(V::str($in, 'username', 64)), V::str($in, 'password', 200), $req));
    }

    private static function loginResponse(array $session): Response
    {
        $days = max(1, (int) Config::get('SESSION_DAYS', '14'));
        return Response::json(['user' => $session['user'], 'csrf' => $session['csrf']])
            ->withCookie(Auth::COOKIE, $session['token'], time() + $days * 86400);
    }

    public static function logout(Request $req): Response
    {
        Auth::logout($req);
        return Response::json(['ok' => true])->withCookie(Auth::COOKIE, '', time() - 3600);
    }

    public static function changePassword(Request $req): array
    {
        $in = $req->json();
        $row = Db::one('SELECT password_hash FROM users WHERE id = ?', [$req->userId()]);
        if (!$row || !password_verify(V::str($in, 'current_password', 200), $row['password_hash'])) {
            throw new HttpError(403, 'Current password is incorrect.');
        }
        $new = V::str($in, 'new_password', 200);
        Auth::validatePassword($new);
        Db::exec('UPDATE users SET password_hash = ? WHERE id = ?', [password_hash($new, PASSWORD_DEFAULT), $req->userId()]);
        // sign out every other session
        Db::exec('DELETE FROM sessions WHERE user_id = ? AND id <> ?', [$req->userId(), $req->session['id']]);
        Audit::log($req->userId(), 'auth.password_changed', [], $req->ip);
        return ['ok' => true];
    }

    public static function sessions(Request $req): array
    {
        return array_map(fn ($s) => [
            'id' => (int) $s['id'], 'ip' => $s['ip'], 'user_agent' => $s['user_agent'],
            'created_at' => V::iso($s['created_at']), 'last_seen_at' => V::iso($s['last_seen_at']),
            'current' => (int) $s['id'] === (int) $req->session['id'],
        ], Db::all('SELECT * FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY last_seen_at DESC', [$req->userId(), Db::now()]));
    }

    public static function revokeSession(Request $req): array
    {
        Db::exec('DELETE FROM sessions WHERE id = ? AND user_id = ?', [$req->intParam('id'), $req->userId()]);
        Audit::log($req->userId(), 'auth.session_revoked', ['session' => $req->intParam('id')], $req->ip);
        return ['ok' => true];
    }
}
