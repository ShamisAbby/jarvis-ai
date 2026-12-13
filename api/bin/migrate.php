<?php
declare(strict_types=1);

// Usage: php api/bin/migrate.php
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
require dirname(__DIR__) . '/src/bootstrap.php';

use Jarvis\Core\Config;
use Jarvis\Core\Migrator;

if (!Config::isConfigured()) {
    fwrite(STDERR, "Jarvis is not configured: create ~/jarvis-data/config.php (see deploy/config.example.php).\n");
    exit(1);
}
$applied = Migrator::run();
echo $applied ? 'Applied: ' . implode(', ', $applied) . "\n" : "Database is up to date.\n";
