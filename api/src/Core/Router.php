<?php
declare(strict_types=1);

namespace Jarvis\Core;

/**
 * Minimal router. Each route declares whether it needs a signed-in user and
 * an optional rate-limit bucket. Mutating requests from a signed-in user must
 * carry the CSRF header that was issued at login.
 */
final class Router
{
    /** @var array<int, array{0:string,1:string,2:callable,3:array}> */
    private array $routes = [];

    public function add(string $method, string $pattern, callable $handler, array $opts = []): void
    {
        $this->routes[] = [$method, $pattern, $handler, $opts + ['auth' => true, 'limit' => null]];
    }

    public function get(string $p, callable $h, array $o = []): void { $this->add('GET', $p, $h, $o); }
    public function post(string $p, callable $h, array $o = []): void { $this->add('POST', $p, $h, $o); }
    public function patch(string $p, callable $h, array $o = []): void { $this->add('PATCH', $p, $h, $o); }
    public function delete(string $p, callable $h, array $o = []): void { $this->add('DELETE', $p, $h, $o); }

    public function dispatch(Request $req): Response
    {
        try {
            $allowed = [];
            foreach ($this->routes as [$method, $pattern, $handler, $opts]) {
                $regex = '#^' . preg_replace('#\{(\w+)\}#', '(?P<$1>[^/]+)', $pattern) . '$#';
                if (!preg_match($regex, $req->path, $m)) {
                    continue;
                }
                if ($method !== $req->method) {
                    $allowed[] = $method;
                    continue;
                }
                $req->params = array_filter($m, 'is_string', ARRAY_FILTER_USE_KEY);
                $this->checkOrigin($req);
                if ($opts['limit']) {
                    [$bucket, $max, $window] = $opts['limit'];
                    RateLimiter::hit($bucket . ':' . $req->ip, (int) $max, (int) $window);
                }
                if ($opts['auth']) {
                    Auth::require($req);
                    RateLimiter::hit('user:' . $req->userId(), 600, 60);
                    if ($req->method !== 'GET') {
                        Auth::requireCsrf($req);
                    }
                }
                $res = $handler($req);
                return $res instanceof Response ? $res : Response::json($res);
            }
            if ($allowed) {
                throw new HttpError(405, 'Method not allowed.');
            }
            throw new HttpError(404, 'Not found.');
        } catch (HttpError $e) {
            return Response::json(['error' => $e->getMessage()] + $e->extra, $e->status);
        } catch (\Throwable $e) {
            Log::error('Unhandled exception', [
                'type' => get_class($e),
                'message' => $e->getMessage(),
                'at' => basename($e->getFile()) . ':' . $e->getLine(),
            ]);
            $msg = Config::isProduction() ? 'Internal error. Reference ' . Request::id() : $e->getMessage();
            return Response::json(['error' => $msg], 500);
        }
    }

    /** Browsers send Origin on cross-site requests; refuse unknown ones. */
    private function checkOrigin(Request $req): void
    {
        $origin = $req->header('origin');
        if ($origin === '' || $req->method === 'GET') {
            return;
        }
        $allowed = array_filter(array_map('trim', explode(',', Config::get('ALLOWED_ORIGINS'))));
        $allowed[] = rtrim(Config::get('APP_URL'), '/');
        if (!Config::isProduction()) {
            $allowed = array_merge($allowed, ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:8080']);
        }
        $host = $req->header('host');
        if ($host !== '') {
            $allowed[] = 'https://' . $host;
            if (!Config::isProduction()) {
                $allowed[] = 'http://' . $host;
            }
        }
        if (!in_array(rtrim($origin, '/'), $allowed, true)) {
            throw new HttpError(403, 'Origin not allowed.');
        }
    }
}
