<?php
declare(strict_types=1);

namespace Jarvis\Core;

use PDO;

/** Thin PDO wrapper. MySQL in production, SQLite for local dev and tests. */
final class Db
{
    private static ?PDO $pdo = null;

    public static function pdo(): PDO
    {
        if (self::$pdo === null) {
            $opts = [
                PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
                PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
                PDO::ATTR_EMULATE_PREPARES => false,
            ];
            if (self::driver() === 'sqlite') {
                $path = Config::get('DB_PATH');
                if ($path !== ':memory:' && !is_dir(dirname($path))) {
                    @mkdir(dirname($path), 0750, true);
                }
                self::$pdo = new PDO('sqlite:' . $path, null, null, $opts);
                self::$pdo->exec('PRAGMA foreign_keys = ON');
                self::$pdo->exec('PRAGMA journal_mode = WAL');
            } else {
                $dsn = sprintf(
                    'mysql:host=%s;port=%s;dbname=%s;charset=utf8mb4',
                    Config::get('DB_HOST', '127.0.0.1'),
                    Config::get('DB_PORT', '3306'),
                    Config::get('DB_NAME')
                );
                self::$pdo = new PDO($dsn, Config::get('DB_USER'), Config::get('DB_PASS'), $opts);
                self::$pdo->exec("SET time_zone = '+00:00'");
            }
        }
        return self::$pdo;
    }

    public static function reset(): void
    {
        self::$pdo = null;
    }

    public static function driver(): string
    {
        return Config::get('DB_DRIVER', 'mysql') === 'sqlite' ? 'sqlite' : 'mysql';
    }

    public static function all(string $sql, array $params = []): array
    {
        $st = self::pdo()->prepare($sql);
        $st->execute($params);
        return $st->fetchAll();
    }

    public static function one(string $sql, array $params = []): ?array
    {
        $st = self::pdo()->prepare($sql);
        $st->execute($params);
        $row = $st->fetch();
        return $row === false ? null : $row;
    }

    public static function value(string $sql, array $params = []): mixed
    {
        $st = self::pdo()->prepare($sql);
        $st->execute($params);
        $v = $st->fetchColumn();
        return $v === false ? null : $v;
    }

    public static function exec(string $sql, array $params = []): int
    {
        $st = self::pdo()->prepare($sql);
        $st->execute($params);
        return $st->rowCount();
    }

    public static function insert(string $table, array $data): int
    {
        $cols = array_keys($data);
        $sql = sprintf(
            'INSERT INTO %s (%s) VALUES (%s)',
            $table,
            implode(',', $cols),
            implode(',', array_map(fn ($c) => ':' . $c, $cols))
        );
        $st = self::pdo()->prepare($sql);
        $st->execute(array_combine(array_map(fn ($c) => ':' . $c, $cols), array_values($data)));
        return (int) self::pdo()->lastInsertId();
    }

    /** Update only whitelisted columns. */
    public static function update(string $table, array $data, string $where, array $params): int
    {
        if (!$data) {
            return 0;
        }
        $sets = [];
        $bind = [];
        foreach ($data as $col => $val) {
            $sets[] = "$col = :set_$col";
            $bind[":set_$col"] = $val;
        }
        $st = self::pdo()->prepare("UPDATE $table SET " . implode(', ', $sets) . " WHERE $where");
        $st->execute($bind + $params);
        return $st->rowCount();
    }

    public static function now(): string
    {
        return gmdate('Y-m-d H:i:s');
    }

    /** Escape LIKE wildcards in user input. Use with: LIKE ? ESCAPE '!' */
    public static function like(string $term): string
    {
        return '%' . strtr($term, ['!' => '!!', '%' => '!%', '_' => '!_']) . '%';
    }
}
