<?php
declare(strict_types=1);

namespace Jarvis\Ai;

use Jarvis\Core\HttpError;
use Jarvis\Security\HttpClient;

/**
 * Provider-neutral chat completion.
 *
 * Neutral message format (also what is stored in the database):
 *   ['role' => 'user',      'text' => '...']
 *   ['role' => 'assistant', 'text' => '...', 'tool_calls' => [['id','name','args'=>[]]]]
 *   ['role' => 'tool',      'tool_call_id' => '...', 'name' => '...', 'content' => '...']
 *
 * Tools: ['name','description','parameters' => JSON schema]
 * Result: ['text' => string, 'tool_calls' => [...], 'model' => string, 'usage' => array]
 */
abstract class Provider
{
    public function __construct(protected string $apiKey, protected string $model)
    {
    }

    public function model(): string
    {
        return $this->model;
    }

    public function withModel(string $model): static
    {
        $c = clone $this;
        $c->model = $model;
        return $c;
    }

    /**
     * Pick a sensible current model from the provider's own list, so a retired
     * default never leaves Jarvis speechless.
     */
    public function pickModel(): ?string
    {
        $models = array_values(array_filter($this->models(), fn ($m) => !preg_match('/embed|tts|audio|image|vision|whisper|dall|moderation|realtime|transcribe|search|aqa|imagen|veo|live|preview-0|exp/i', $m)));
        foreach (['/claude-sonnet/', '/gemini-[\d.]+-flash(?!-lite)/', '/gemini-[\d.]+-flash/', '/gpt-[\d.]+-mini/', '/gpt-[\d.]+$/', '/./'] as $re) {
            $hits = array_values(array_filter($models, fn ($m) => preg_match($re, $m)));
            if ($hits) {
                rsort($hits, SORT_NATURAL); // newest version first
                return $hits[0];
            }
        }
        return null;
    }

    abstract public function complete(string $system, array $messages, array $tools, float $temperature): array;

    /** @return string[] */
    abstract public function models(): array;

    /** Test hook: when set, every request uses this provider. */
    public static ?Provider $fake = null;

    public static function make(string $name, string $apiKey, string $model): self
    {
        if (self::$fake !== null) {
            return self::$fake;
        }
        if ($apiKey === '') {
            throw new HttpError(424, "No API key is configured for the '$name' provider. Add one in Settings → AI.");
        }
        return match ($name) {
            'anthropic' => new AnthropicProvider($apiKey, $model ?: 'claude-sonnet-5-5'),
            'openai' => new OpenAiProvider($apiKey, $model ?: 'gpt-5-mini', 'https://api.openai.com/v1'),
            'gemini' => new OpenAiProvider($apiKey, $model ?: 'gemini-3.5-flash-lite', 'https://generativelanguage.googleapis.com/v1beta/openai'),
            'openrouter' => new OpenAiProvider($apiKey, $model ?: 'anthropic/claude-sonnet-4.5', 'https://openrouter.ai/api/v1'),
            default => throw new HttpError(422, "Unknown provider '$name'."),
        };
    }

    protected function post(string $url, array $headers, array $payload): array
    {
        $res = HttpClient::json('POST', $url, $headers, $payload, 120);
        if ($res['status'] >= 400 || $res['data'] === null) {
            $msg = $res['data']['error']['message'] ?? $res['data']['error'] ?? substr($res['body'], 0, 300);
            if (is_array($msg)) {
                $msg = json_encode($msg);
            }
            if ($res['status'] === 404 || preg_match('/model.{0,80}(not found|no longer available|does not exist|deprecated)/i', (string) $msg)) {
                throw new ModelUnavailable((string) $msg);
            }
            $status = in_array($res['status'], [401, 403], true) ? 424 : 502;
            throw new HttpError($status, 'AI provider error (' . $res['status'] . '): ' . mb_substr((string) $msg, 0, 300));
        }
        return $res['data'];
    }
}
