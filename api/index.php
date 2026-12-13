<?php
declare(strict_types=1);

/**
 * Jarvis AI API — single entry point. Everything under /api/* is routed here
 * by the .htaccess at the web root.
 */
require __DIR__ . '/src/bootstrap.php';

use Jarvis\Core\Config;
use Jarvis\Core\Migrator;
use Jarvis\Core\Request;
use Jarvis\Core\Response;

if (!Config::isConfigured()) {
    Response::json([
        'error' => 'Jarvis is not configured on this server yet.',
        'configured' => false,
    ], 503)->send();
    exit;
}

try {
    Migrator::ensure();
} catch (\Throwable $e) {
    \Jarvis\Core\Log::error('migration failed', ['error' => $e->getMessage()]);
    Response::json(['error' => 'Database is not reachable. Reference ' . Request::id()], 503)->send();
    exit;
}

$router = (require __DIR__ . '/routes.php')();
$router->dispatch(Request::fromGlobals())->send();
