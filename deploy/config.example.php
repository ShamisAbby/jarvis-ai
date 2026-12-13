<?php
/**
 * Jarvis AI server configuration — copy to ~/jarvis-data/config.php on the
 * server (preferred, outside the web root) or to <web root>/storage/config.php.
 * NEVER commit the real file.
 *
 * Generate secrets with:  openssl rand -hex 32   (APP_KEY)
 *                         openssl rand -hex 16   (SETUP_TOKEN)
 */
return [
    'APP_ENV' => 'production',
    'APP_URL' => 'https://jarvis.shamisaziz.com',
    'APP_KEY' => 'REPLACE_WITH_64_HEX_CHARS',     // encrypts API keys & passwords stored in the DB — keep it safe, never change it
    'SETUP_TOKEN' => 'REPLACE_WITH_RANDOM_TOKEN', // needed once, to create your owner account

    // MySQL (Hostinger: hPanel → Databases). Connect via 127.0.0.1 from the app.
    'DB_DRIVER' => 'mysql',
    'DB_HOST' => '127.0.0.1',
    'DB_PORT' => '3306',
    'DB_NAME' => 'u713307449_jarvis',
    'DB_USER' => 'u713307449_jarvis',
    'DB_PASS' => 'REPLACE',

    // Optional server-wide API keys (each can also be set per user in Settings, stored encrypted)
    'ANTHROPIC_API_KEY' => '',
    'OPENAI_API_KEY' => '',
    'GEMINI_API_KEY' => '',
    'OPENROUTER_API_KEY' => '',
    'ELEVENLABS_API_KEY' => '',
    'TAVILY_API_KEY' => '',
    'BRAVE_SEARCH_API_KEY' => '',
    'DEFAULT_PROVIDER' => 'anthropic',
    'DEFAULT_MODEL' => '',
];
