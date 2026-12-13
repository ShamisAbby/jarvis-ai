<?php
declare(strict_types=1);

namespace Jarvis\Core;

final class HttpError extends \RuntimeException
{
    public function __construct(public readonly int $status, string $message, public readonly array $extra = [])
    {
        parent::__construct($message, $status);
    }
}
