<?php
declare(strict_types=1);

namespace Jarvis\Core;

final class Request
{
    private static ?string $id = null;
    public array $params = [];
    public ?array $user = null;
    public ?array $session = null;

    public function __construct(
        public readonly string $method,
        public readonly string $path,
        public readonly array $query,
        public readonly array $headers,
        private readonly string $rawBody,
        public readonly string $ip,
        public readonly array $files = [],
        public readonly array $cookies = [],
    ) {
    }

    public static function fromGlobals(): self
    {
        $uri = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
        // The API lives under /api; strip everything up to it.
        $pos = strpos($uri, '/api/');
        $path = $pos === false ? '/' : substr($uri, $pos + 4);
        $headers = [];
        foreach ($_SERVER as $k => $v) {
            if (str_starts_with($k, 'HTTP_')) {
                $headers[strtolower(str_replace('_', '-', substr($k, 5)))] = (string) $v;
            }
        }
        if (isset($_SERVER['CONTENT_TYPE'])) {
            $headers['content-type'] = (string) $_SERVER['CONTENT_TYPE'];
        }
        return new self(
            strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET'),
            '/' . trim($path, '/'),
            $_GET,
            $headers,
            (string) file_get_contents('php://input'),
            self::clientIp(),
            $_FILES,
            $_COOKIE,
        );
    }

    private static function clientIp(): string
    {
        // Hostinger sits behind its own proxy layer; only trust the first hop it sets.
        foreach (['HTTP_CF_CONNECTING_IP', 'HTTP_X_REAL_IP', 'REMOTE_ADDR'] as $k) {
            if (!empty($_SERVER[$k]) && filter_var($_SERVER[$k], FILTER_VALIDATE_IP)) {
                return (string) $_SERVER[$k];
            }
        }
        return '0.0.0.0';
    }

    public static function id(): string
    {
        return self::$id ??= bin2hex(random_bytes(6));
    }

    public function header(string $name): string
    {
        return $this->headers[strtolower($name)] ?? '';
    }

    public function json(): array
    {
        if ($this->rawBody === '') {
            return [];
        }
        $data = json_decode($this->rawBody, true);
        if (!is_array($data)) {
            throw new HttpError(400, 'Request body must be a JSON object.');
        }
        return $data;
    }

    public function param(string $name): string
    {
        return (string) ($this->params[$name] ?? '');
    }

    public function intParam(string $name): int
    {
        $v = $this->params[$name] ?? '';
        if (!ctype_digit((string) $v)) {
            throw new HttpError(400, "Invalid $name.");
        }
        return (int) $v;
    }

    public function userId(): int
    {
        return (int) ($this->user['id'] ?? 0);
    }
}
