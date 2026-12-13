<?php
// Local development: php -S 127.0.0.1:8080 api/dev-router.php
// Serves the built web app from web/dist and the API from api/index.php.
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH) ?: '/';
if (str_starts_with($path, '/api/')) {
    require __DIR__ . '/index.php';
    return true;
}
$dist = dirname(__DIR__) . '/web/dist';
$file = realpath($dist . $path);
if ($file && str_starts_with($file, realpath($dist)) && is_file($file)) {
    $types = ['js' => 'application/javascript', 'css' => 'text/css', 'svg' => 'image/svg+xml', 'png' => 'image/png', 'woff2' => 'font/woff2', 'woff' => 'font/woff', 'webmanifest' => 'application/manifest+json', 'html' => 'text/html'];
    header('Content-Type: ' . ($types[pathinfo($file, PATHINFO_EXTENSION)] ?? 'application/octet-stream'));
    readfile($file);
    return true;
}
header('Content-Type: text/html');
readfile($dist . '/index.html');
return true;
