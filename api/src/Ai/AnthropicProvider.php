<?php
declare(strict_types=1);

namespace Jarvis\Ai;

use Jarvis\Security\HttpClient;

final class AnthropicProvider extends Provider
{
    private const URL = 'https://api.anthropic.com/v1';

    private function headers(): array
    {
        return ['x-api-key' => $this->apiKey, 'anthropic-version' => '2023-06-01'];
    }

    public function complete(string $system, array $messages, array $tools, float $temperature): array
    {
        $out = [];
        foreach ($messages as $m) {
            if ($m['role'] === 'user') {
                $out[] = ['role' => 'user', 'content' => [['type' => 'text', 'text' => $m['text'] !== '' ? $m['text'] : '(empty)']]];
            } elseif ($m['role'] === 'assistant') {
                $blocks = [];
                if (($m['text'] ?? '') !== '') {
                    $blocks[] = ['type' => 'text', 'text' => $m['text']];
                }
                foreach ($m['tool_calls'] ?? [] as $tc) {
                    $blocks[] = ['type' => 'tool_use', 'id' => $tc['id'], 'name' => $tc['name'], 'input' => (object) ($tc['args'] ?? [])];
                }
                $out[] = ['role' => 'assistant', 'content' => $blocks ?: [['type' => 'text', 'text' => '…']]];
            } elseif ($m['role'] === 'tool') {
                $block = ['type' => 'tool_result', 'tool_use_id' => $m['tool_call_id'], 'content' => (string) $m['content']];
                $last = count($out) - 1;
                // consecutive tool results share one user turn
                if ($last >= 0 && $out[$last]['role'] === 'user' && ($out[$last]['content'][0]['type'] ?? '') === 'tool_result') {
                    $out[$last]['content'][] = $block;
                } else {
                    $out[] = ['role' => 'user', 'content' => [$block]];
                }
            }
        }
        $payload = [
            'model' => $this->model,
            'max_tokens' => 4096,
            'system' => $system,
            'messages' => $out,
            'temperature' => $temperature,
        ];
        if ($tools) {
            $payload['tools'] = array_map(fn ($t) => [
                'name' => $t['name'],
                'description' => $t['description'],
                'input_schema' => $t['parameters'],
            ], $tools);
        }
        $data = $this->post(self::URL . '/messages', $this->headers(), $payload);
        $text = '';
        $calls = [];
        foreach ($data['content'] ?? [] as $block) {
            if ($block['type'] === 'text') {
                $text .= $block['text'];
            } elseif ($block['type'] === 'tool_use') {
                $calls[] = ['id' => $block['id'], 'name' => $block['name'], 'args' => (array) $block['input']];
            }
        }
        return ['text' => trim($text), 'tool_calls' => $calls, 'model' => $data['model'] ?? $this->model, 'usage' => $data['usage'] ?? []];
    }

    public function models(): array
    {
        $res = HttpClient::json('GET', self::URL . '/models?limit=100', $this->headers(), null, 20);
        return array_values(array_map(fn ($m) => $m['id'], $res['data']['data'] ?? []));
    }
}
