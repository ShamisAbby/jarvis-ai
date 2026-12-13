<?php
declare(strict_types=1);

namespace Jarvis\Core;

final class Migrator
{
    /** Run pending migrations once per deployed version (cheap marker-file check). */
    public static function ensure(): void
    {
        $files = glob(dirname(__DIR__, 2) . '/migrations/*.php') ?: [];
        sort($files);
        $latest = $files ? basename(end($files), '.php') : '';
        $marker = Config::dataDir() . '/.schema-version';
        if (is_file($marker) && trim((string) file_get_contents($marker)) === $latest) {
            return;
        }
        $fp = fopen($marker . '.lock', 'c');
        if ($fp && flock($fp, LOCK_EX)) {
            self::run();
            file_put_contents($marker, $latest);
            flock($fp, LOCK_UN);
        }
    }

    /** @return string[] names of migrations applied */
    public static function run(): array
    {
        $pdo = Db::pdo();
        $pdo->exec('CREATE TABLE IF NOT EXISTS schema_migrations (version VARCHAR(64) NOT NULL PRIMARY KEY, applied_at VARCHAR(32) NOT NULL)');
        $done = array_column(Db::all('SELECT version FROM schema_migrations'), 'version');
        $applied = [];
        $files = glob(dirname(__DIR__, 2) . '/migrations/*.php') ?: [];
        sort($files);
        foreach ($files as $file) {
            $version = basename($file, '.php');
            if (in_array($version, $done, true)) {
                continue;
            }
            $statements = (require $file)(Db::driver());
            // MySQL DDL auto-commits, so apply statement by statement.
            foreach ($statements as $sql) {
                $pdo->exec($sql);
            }
            Db::insert('schema_migrations', ['version' => $version, 'applied_at' => gmdate('c')]);
            $applied[] = $version;
        }
        return $applied;
    }
}
