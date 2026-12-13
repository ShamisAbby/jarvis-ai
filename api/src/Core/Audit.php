<?php
declare(strict_types=1);

namespace Jarvis\Core;

use Jarvis\Security\CredentialStripper;

/** Append-only audit trail of important actions. */
final class Audit
{
    public static function log(?int $userId, string $action, array $detail = [], string $ip = ''): void
    {
        try {
            Db::insert('audit_log', [
                'user_id' => $userId,
                'action' => substr($action, 0, 64),
                'detail' => CredentialStripper::strip((string) json_encode($detail, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)),
                'ip' => substr($ip, 0, 45),
                'created_at' => Db::now(),
            ]);
        } catch (\Throwable $e) {
            Log::error('audit write failed', ['action' => $action, 'error' => $e->getMessage()]);
        }
    }
}
