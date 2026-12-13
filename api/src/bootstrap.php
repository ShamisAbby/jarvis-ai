<?php
declare(strict_types=1);

/**
 * Jarvis AI API bootstrap: autoloader, configuration, error handling.
 * No Composer dependencies on purpose — the API runs on plain shared hosting.
 */

spl_autoload_register(static function (string $class): void {
    $prefix = 'Jarvis\\';
    if (strncmp($class, $prefix, strlen($prefix)) !== 0) {
        return;
    }
    $file = __DIR__ . '/' . str_replace('\\', '/', substr($class, strlen($prefix))) . '.php';
    if (is_file($file)) {
        require $file;
    }
});

use Jarvis\Core\Config;
use Jarvis\Core\Log;

Config::load();
date_default_timezone_set('UTC');
ini_set('display_errors', '0');
error_reporting(E_ALL);

set_error_handler(static function (int $no, string $str, string $file, int $line): bool {
    if (!(error_reporting() & $no)) {
        return false;
    }
    throw new ErrorException($str, 0, $no, $file, $line);
});
