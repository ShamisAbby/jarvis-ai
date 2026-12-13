<?php
declare(strict_types=1);

namespace Jarvis\Core;

/**
 * Configuration comes from a PHP file that lives OUTSIDE the repository and,
 * in production, outside the web root. Lookup order:
 *   1. JARVIS_CONFIG environment variable (absolute path)
 *   2. ~/jarvis-data/config.php            (production, outside the web root — preferred)
 *   3. <web root>/storage/config.php        (production fallback; storage/ is denied by
 *                                            .htaccess and never touched by deployments)
 *   4. <repo>/api/config.local.php          (local development, git-ignored)
 * Every value can also be overridden by an environment variable of the same
 * name (useful for CI and tests).
 */
final class Config
{
    private static array $values = [];
    private static ?string $source = null;

    private const DEFAULTS = [
        'APP_ENV' => 'production',
        'APP_URL' => 'https://jarvis.shamisaziz.com',
        'APP_KEY' => '',                 // 64 hex chars; encrypts stored secrets
        'DB_DRIVER' => 'mysql',          // mysql | sqlite
        'DB_HOST' => '127.0.0.1',
        'DB_PORT' => '3306',
        'DB_NAME' => '',
        'DB_USER' => '',
        'DB_PASS' => '',
        'DB_PATH' => '',                 // sqlite file
        'DATA_DIR' => '',                // uploads, logs; defaults next to config
        'SETUP_TOKEN' => '',             // required to create the first account
        'SESSION_DAYS' => '14',
        'ALLOWED_ORIGINS' => '',         // extra origins allowed to call the API
        // AI providers (keys can also be stored encrypted from the Settings UI)
        'ANTHROPIC_API_KEY' => '',
        'OPENAI_API_KEY' => '',
        'GEMINI_API_KEY' => '',
        'OPENROUTER_API_KEY' => '',
        'DEFAULT_PROVIDER' => 'anthropic',
        'DEFAULT_MODEL' => '',
        // Optional integrations
        'ELEVENLABS_API_KEY' => '',
        'TAVILY_API_KEY' => '',
        'BRAVE_SEARCH_API_KEY' => '',
    ];

    public static function load(?string $path = null): void
    {
        $candidates = array_filter([
            $path,
            getenv('JARVIS_CONFIG') ?: null,
            self::home() ? self::home() . '/jarvis-data/config.php' : null,
            dirname(__DIR__, 3) . '/storage/config.php',
            dirname(__DIR__, 2) . '/config.local.php',
        ]);
        $values = [];
        foreach ($candidates as $file) {
            if (is_file($file) && is_readable($file)) {
                $loaded = require $file;
                if (is_array($loaded)) {
                    $values = $loaded;
                    self::$source = $file;
                }
                break;
            }
        }
        foreach (self::DEFAULTS as $k => $default) {
            $env = getenv('JARVIS_' . $k);
            if ($env !== false && $env !== '') {
                $values[$k] = $env;
            }
            $values[$k] = isset($values[$k]) ? (string) $values[$k] : $default;
        }
        if ($values['DATA_DIR'] === '') {
            $values['DATA_DIR'] = self::$source
                ? dirname(self::$source)
                : dirname(__DIR__, 2) . '/storage';
        }
        self::$values = $values;
        if ($values['APP_KEY'] === '' && self::$source !== null) {
            self::loadGeneratedSecrets();
        }
    }

    /**
     * When the config file sets no APP_KEY / SETUP_TOKEN, they are generated
     * once on the server itself and kept in DATA_DIR/secrets.php (mode 0600),
     * so these secrets never travel through deploy tooling or chat.
     */
    private static function loadGeneratedSecrets(): void
    {
        $file = rtrim(self::$values['DATA_DIR'], '/') . '/secrets.php';
        if (!is_file($file)) {
            if (!is_dir(dirname($file)) && !@mkdir(dirname($file), 0750, true)) {
                return;
            }
            $content = "<?php\n// Generated on the server " . gmdate('c') . ". Keep private; losing APP_KEY makes stored API keys unreadable.\nreturn " . var_export([
                'APP_KEY' => bin2hex(random_bytes(32)),
                'SETUP_TOKEN' => bin2hex(random_bytes(12)),
            ], true) . ";\n";
            // 'x' = create exclusively: if two requests race, the first writer wins.
            $fp = @fopen($file, 'x');
            if ($fp) {
                @chmod($file, 0600);
                fwrite($fp, $content);
                fclose($fp);
            } else {
                usleep(200000);
            }
        }
        if (!is_file($file) || filesize($file) === 0) {
            return;
        }
        $generated = require $file;
        foreach (['APP_KEY', 'SETUP_TOKEN'] as $k) {
            if (self::$values[$k] === '' && !empty($generated[$k])) {
                self::$values[$k] = (string) $generated[$k];
            }
        }
    }

    public static function get(string $key, string $default = ''): string
    {
        $v = self::$values[$key] ?? '';
        return $v === '' ? $default : $v;
    }

    public static function set(string $key, string $value): void
    {
        self::$values[$key] = $value;
    }

    public static function isConfigured(): bool
    {
        return self::get('APP_KEY') !== '' && (
            self::get('DB_DRIVER') === 'sqlite' ? self::get('DB_PATH') !== '' : self::get('DB_NAME') !== ''
        );
    }

    public static function isProduction(): bool
    {
        return self::get('APP_ENV') === 'production';
    }

    public static function dataDir(string $sub = ''): string
    {
        $dir = rtrim(self::get('DATA_DIR'), '/') . ($sub !== '' ? '/' . $sub : '');
        if (!is_dir($dir)) {
            @mkdir($dir, 0750, true);
        }
        return $dir;
    }

    private static function home(): ?string
    {
        $h = getenv('HOME');
        if ($h) {
            return rtrim($h, '/');
        }
        if (function_exists('posix_getpwuid') && function_exists('posix_geteuid')) {
            $info = posix_getpwuid(posix_geteuid());
            return $info['dir'] ?? null;
        }
        return null;
    }
}
