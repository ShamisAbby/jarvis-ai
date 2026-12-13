<?php
declare(strict_types=1);

namespace Jarvis\Ai;

use Jarvis\Security\HttpClient;

/** OpenAI Chat Completions — also used for Gemini and OpenRouter (compatible APIs). */
final class OpenAiProvider extends Provider
{
    public function __construct(string $apiKey, string $model, private string $baseUrl)
    {
        parent::__construct($apiKey, $model);
    }

    /** Convert neutral messages to OpenAI format (also used for the local relay). */
    public static function toOpenAi(string $system, array $messages): array
    {
        $out = [['role' => 'system', 'content' => $system]];
        foreach ($messages as $m) {
            if ($m['role'] === 'user') {
                $out[] = ['role' => 'user', 'content' => $m['text']];
            } elseif ($m['role'] === 'assistant') {
                $msg = ['role' => 'assistant', 'content' => $m['text'] ?? ''];
                if (!empty($m['tool_calls'])) {
                    $msg['tool_calls'] = array_map(fn ($tc) => [
                        'id' => $tc['id'],
                        'type' => 'function',
                        'function' => ['name' => $tc['name'], 'arguments' => json_encode((object) ($tc['args'] ?? []))],
                    ], $m['tool_calls']);
                }
                $out[] = $msg;
            } elseif ($m['role'] === 'tool') {
                $out[] = ['role' => 'tool', 'tool_call_id' => $m['tool_call_id'], 'content' => (string) $m['content']];
            }
        }
        return $out;
    }

    public static function toolsToOpenAi(array $tools): array
    {
        return array_map(fn ($t) => [
            'type' => 'function',
            'function' => ['name' => $t['name'], 'description' => $t['description'], 'parameters' => $t['parameters']],
        ], $tools);
    }

    /** Parse an OpenAI-format assistant message into the neutral format. */
    public static function fromOpenAi(array $msg): array
    {
        $calls = [];
        foreach ($msg['tool_calls'] ?? [] as $tc) {
            $args = json_decode($tc['function']['arguments'] ?? '{}', true);
            $calls[] = [
                'id' => (string) ($tc['id'] ?? ('call_' . bin2hex(random_bytes(6)))),
                'name' => (string) ($tc['function']['name'] ?? ''),
                'args' => is_array($args) ? $args : [],
            ];
        }
        $content = $msg['content'] ?? '';
        if (is_array($content)) {
            $content = implode('', array_map(fn ($c) => $c['text'] ?? '', $content));
        }
        return ['text' => trim((string) $content), 'tool_calls' => $calls];
    }

    public function complete(string $system, array $messages, array $tools, float $temperature): array
    {
        $payload = ['model' => $this->model, 'messages' => self::toOpenAi($system, $messages)];
        // Reasoning models reject a custom temperature; only send it when not default.
        if (abs($temperature - 1.0) > 0.01 && !preg_match('/^(o\d|gpt-5)/', $this->model)) {
            $payload['temperature'] = $temperature;
        }
        if ($tools) {
            $payload['tools'] = self::toolsToOpenAi($tools);
        }
        $headers = ['Authorization' => 'Bearer ' . $this->apiKey];
        if (str_contains($this->baseUrl, 'openrouter')) {
            $headers['HTTP-Referer'] = 'https://jarvis.shamisaziz.com';
            $headers['X-Title'] = 'Jarvis AI';
        }
        $data = $this->post($this->baseUrl . '/chat/completions', $headers, $payload);
        $parsed = self::fromOpenAi($data['choices'][0]['message'] ?? []);
        return $parsed + ['model' => $data['model'] ?? $this->model, 'usage' => $data['usage'] ?? []];
    }

    public function models(): array
    {
        $res = HttpClient::json('GET', $this->baseUrl . '/models', ['Authorization' => 'Bearer ' . $this->apiKey], null, 20);
        $ids = array_map(fn ($m) => preg_replace('#^models/#', '', (string) $m['id']), $res['data']['data'] ?? []);
        sort($ids);
        return array_values($ids);
    }
}
