<?php
declare(strict_types=1);

namespace Jarvis\Core;

final class Response
{
    public array $headers = ['Content-Type' => 'application/json; charset=utf-8'];
    public array $cookies = [];

    public function __construct(public int $status = 200, public mixed $body = null)
    {
    }

    public static function json(mixed $data, int $status = 200): self
    {
        return new self($status, $data);
    }

    public static function raw(string $bytes, string $contentType, int $status = 200): self
    {
        $r = new self($status, $bytes);
        $r->headers['Content-Type'] = $contentType;
        return $r;
    }

    public function withCookie(string $name, string $value, int $expires): self
    {
        $this->cookies[] = [$name, $value, $expires];
        return $this;
    }

    public function encoded(): string
    {
        if (is_string($this->body) && !str_starts_with($this->headers['Content-Type'], 'application/json')) {
            return $this->body;
        }
        return (string) json_encode($this->body, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
    }

    public function send(): void
    {
        http_response_code($this->status);
        $secure = Config::isProduction() || (($_SERVER['HTTPS'] ?? '') === 'on');
        foreach ($this->headers as $k => $v) {
            header("$k: $v");
        }
        header('X-Content-Type-Options: nosniff');
        header('Cache-Control: no-store');
        header('Referrer-Policy: no-referrer');
        header('X-Request-Id: ' . Request::id());
        foreach ($this->cookies as [$name, $value, $expires]) {
            setcookie($name, $value, [
                'expires' => $expires,
                'path' => '/',
                'secure' => $secure,
                'httponly' => true,
                'samesite' => 'Strict',
            ]);
        }
        echo $this->encoded();
    }
}
