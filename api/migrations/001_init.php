<?php
declare(strict_types=1);

/**
 * Initial schema. $d is 'mysql' or 'sqlite'. Kept to portable SQL; the only
 * differences are the auto-increment key, text sizes and table options.
 */
return static function (string $d): array {
    $pk = $d === 'sqlite' ? 'INTEGER PRIMARY KEY AUTOINCREMENT' : 'INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY';
    $fk = $d === 'sqlite' ? 'INTEGER' : 'INT UNSIGNED';
    $long = $d === 'sqlite' ? 'TEXT' : 'MEDIUMTEXT';
    $opt = $d === 'sqlite' ? '' : ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';
    $ts = $d === 'sqlite' ? 'TEXT' : 'DATETIME';

    return [
        "CREATE TABLE users (
            id $pk,
            username VARCHAR(64) NOT NULL UNIQUE,
            password_hash VARCHAR(255) NOT NULL,
            display_name VARCHAR(100) NOT NULL,
            failed_logins INT NOT NULL DEFAULT 0,
            locked_until $ts NULL,
            last_login_at $ts NULL,
            created_at $ts NOT NULL
        )$opt",
        "CREATE TABLE sessions (
            id $pk,
            user_id $fk NOT NULL,
            token_hash CHAR(64) NOT NULL UNIQUE,
            csrf_token VARCHAR(64) NOT NULL,
            ip VARCHAR(45) NOT NULL,
            user_agent VARCHAR(255) NOT NULL DEFAULT '',
            created_at $ts NOT NULL,
            last_seen_at $ts NOT NULL,
            expires_at $ts NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )$opt",
        "CREATE TABLE rate_limits (
            rkey VARCHAR(40) NOT NULL,
            window_start INT NOT NULL,
            hits INT NOT NULL DEFAULT 0,
            PRIMARY KEY (rkey, window_start)
        )$opt",
        "CREATE TABLE settings (
            user_id $fk NOT NULL,
            skey VARCHAR(64) NOT NULL,
            value TEXT NOT NULL,
            encrypted SMALLINT NOT NULL DEFAULT 0,
            updated_at $ts NOT NULL,
            PRIMARY KEY (user_id, skey),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )$opt",
        "CREATE TABLE conversations (
            id $pk,
            user_id $fk NOT NULL,
            title VARCHAR(200) NOT NULL,
            created_at $ts NOT NULL,
            updated_at $ts NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )$opt",
        "CREATE TABLE messages (
            id $pk,
            conversation_id $fk NOT NULL,
            role VARCHAR(16) NOT NULL,
            content $long NOT NULL,
            created_at $ts NOT NULL,
            FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
        )$opt",
        "CREATE TABLE memories (
            id $pk,
            user_id $fk NOT NULL,
            content VARCHAR(1000) NOT NULL,
            category VARCHAR(32) NOT NULL DEFAULT 'general',
            created_at $ts NOT NULL,
            updated_at $ts NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )$opt",
        "CREATE TABLE tasks (
            id $pk,
            user_id $fk NOT NULL,
            title VARCHAR(300) NOT NULL,
            notes TEXT NULL,
            status VARCHAR(16) NOT NULL DEFAULT 'open',
            priority VARCHAR(8) NOT NULL DEFAULT 'normal',
            due_at $ts NULL,
            created_at $ts NOT NULL,
            completed_at $ts NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )$opt",
        "CREATE TABLE notes (
            id $pk,
            user_id $fk NOT NULL,
            title VARCHAR(200) NOT NULL,
            body $long NOT NULL,
            tags VARCHAR(300) NOT NULL DEFAULT '',
            pinned SMALLINT NOT NULL DEFAULT 0,
            created_at $ts NOT NULL,
            updated_at $ts NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )$opt",
        "CREATE TABLE reminders (
            id $pk,
            user_id $fk NOT NULL,
            text VARCHAR(500) NOT NULL,
            due_at $ts NOT NULL,
            status VARCHAR(16) NOT NULL DEFAULT 'pending',
            created_at $ts NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )$opt",
        "CREATE TABLE files (
            id $pk,
            user_id $fk NOT NULL,
            original_name VARCHAR(255) NOT NULL,
            stored_name VARCHAR(80) NOT NULL,
            mime VARCHAR(100) NOT NULL,
            size INT NOT NULL,
            text_content $long NULL,
            created_at $ts NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )$opt",
        "CREATE TABLE pending_actions (
            id $pk,
            user_id $fk NOT NULL,
            conversation_id $fk NOT NULL,
            tool_call_id VARCHAR(100) NOT NULL,
            type VARCHAR(40) NOT NULL,
            params TEXT NOT NULL,
            risk VARCHAR(8) NOT NULL,
            status VARCHAR(16) NOT NULL DEFAULT 'pending',
            result TEXT NULL,
            created_at $ts NOT NULL,
            resolved_at $ts NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
            FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
        )$opt",
        "CREATE TABLE audit_log (
            id $pk,
            user_id $fk NULL,
            action VARCHAR(64) NOT NULL,
            detail TEXT NOT NULL,
            ip VARCHAR(45) NOT NULL DEFAULT '',
            created_at $ts NOT NULL
        )$opt",
        "CREATE INDEX idx_messages_conv ON messages (conversation_id, id)",
        "CREATE INDEX idx_conv_user ON conversations (user_id, updated_at)",
        "CREATE INDEX idx_tasks_user ON tasks (user_id, status)",
        "CREATE INDEX idx_reminders_due ON reminders (user_id, status, due_at)",
        "CREATE INDEX idx_audit_user ON audit_log (user_id, id)",
        "CREATE INDEX idx_mem_user ON memories (user_id)",
    ];
};
