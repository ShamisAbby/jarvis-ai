<?php
declare(strict_types=1);

namespace Jarvis\Core;

/**
 * Cookie sessions backed by the database.
 *  - The cookie holds a random 256-bit token; only its SHA-256 is stored.
 *  - Cookie: HttpOnly, Secure (production), SameSite=Strict.
 *  - Every non-GET request also needs the X-Jarvis-CSRF header (issued at login).
 *  - Brute force: per-IP rate limit plus a per-account lockout.
 */
final class Auth
{
    public const COOKIE = 'jarvis_session';
    private const MAX_FAILS = 5;
    private const LOCK_MINUTES = 15;

    public static function require(Request $req): void
    {
        $token = $req->cookies[self::COOKIE] ?? '';
        if ($token === '' || strlen($token) > 128) {
            throw new HttpError(401, 'Not signed in.');
        }
        $row = Db::one(
            'SELECT s.*, u.username, u.display_name FROM sessions s JOIN users u ON u.id = s.user_id
             WHERE s.token_hash = ? AND s.expires_at > ?',
            [hash('sha256', $token), Db::now()]
        );
        if (!$row) {
            throw new HttpError(401, 'Session expired. Please sign in again.');
        }
        $req->session = $row;
        $req->user = ['id' => (int) $row['user_id'], 'username' => $row['username'], 'display_name' => $row['display_name']];
        if (strtotime($row['last_seen_at'] . ' UTC') < time() - 300) {
            Db::exec('UPDATE sessions SET last_seen_at = ? WHERE id = ?', [Db::now(), $row['id']]);
        }
    }

    public static function requireCsrf(Request $req): void
    {
        $sent = $req->header('x-jarvis-csrf');
        if ($sent === '' || !hash_equals((string) $req->session['csrf_token'], $sent)) {
            throw new HttpError(403, 'Security token missing or invalid. Reload the page.');
        }
    }

    public static function userCount(): int
    {
        return (int) Db::value('SELECT COUNT(*) FROM users');
    }

    public static function createUser(string $username, string $password, string $displayName): int
    {
        self::validatePassword($password);
        return Db::insert('users', [
            'username' => $username,
            'password_hash' => password_hash($password, PASSWORD_DEFAULT),
            'display_name' => $displayName,
            'failed_logins' => 0,
            'created_at' => Db::now(),
        ]);
    }

    public static function validatePassword(string $password): void
    {
        if (strlen($password) < 10) {
            throw new HttpError(422, 'Password must be at least 10 characters.');
        }
        if (!preg_match('/[A-Za-z]/', $password) || !preg_match('/\d/', $password)) {
            throw new HttpError(422, 'Password must contain letters and numbers.');
        }
    }

    /** @return array{user: array, token: string, csrf: string} */
    public static function login(string $username, string $password, Request $req): array
    {
        $user = Db::one('SELECT * FROM users WHERE username = ?', [$username]);
        if ($user && $user['locked_until'] && strtotime($user['locked_until'] . ' UTC') > time()) {
            throw new HttpError(423, 'Account temporarily locked after failed attempts. Try again later.');
        }
        // Always run password_verify to keep timing similar for unknown users.
        $hash = $user['password_hash'] ?? password_hash(random_bytes(8), PASSWORD_DEFAULT);
        $ok = password_verify($password, $hash) && $user !== null;
        if (!$ok) {
            if ($user) {
                $fails = (int) $user['failed_logins'] + 1;
                $lock = $fails >= self::MAX_FAILS ? gmdate('Y-m-d H:i:s', time() + self::LOCK_MINUTES * 60) : null;
                Db::exec('UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?', [$lock ? 0 : $fails, $lock, $user['id']]);
                Audit::log((int) $user['id'], 'auth.login_failed', ['ip' => $req->ip, 'locked' => (bool) $lock], $req->ip);
            }
            throw new HttpError(401, 'Invalid username or password.');
        }
        if (password_needs_rehash($user['password_hash'], PASSWORD_DEFAULT)) {
            Db::exec('UPDATE users SET password_hash = ? WHERE id = ?', [password_hash($password, PASSWORD_DEFAULT), $user['id']]);
        }
        Db::exec('UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = ? WHERE id = ?', [Db::now(), $user['id']]);
        $token = bin2hex(random_bytes(32));
        $csrf = bin2hex(random_bytes(24));
        $days = max(1, (int) Config::get('SESSION_DAYS', '14'));
        Db::insert('sessions', [
            'user_id' => $user['id'],
            'token_hash' => hash('sha256', $token),
            'csrf_token' => $csrf,
            'ip' => $req->ip,
            'user_agent' => substr($req->header('user-agent'), 0, 255),
            'created_at' => Db::now(),
            'last_seen_at' => Db::now(),
            'expires_at' => gmdate('Y-m-d H:i:s', time() + $days * 86400),
        ]);
        Db::exec('DELETE FROM sessions WHERE expires_at < ?', [Db::now()]);
        Audit::log((int) $user['id'], 'auth.login', ['ip' => $req->ip], $req->ip);
        return [
            'user' => ['id' => (int) $user['id'], 'username' => $user['username'], 'display_name' => $user['display_name']],
            'token' => $token,
            'csrf' => $csrf,
        ];
    }

    public static function logout(Request $req): void
    {
        if ($req->session) {
            Db::exec('DELETE FROM sessions WHERE id = ?', [$req->session['id']]);
            Audit::log($req->userId(), 'auth.logout', [], $req->ip);
        }
    }
}
