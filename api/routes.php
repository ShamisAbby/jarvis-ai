<?php
declare(strict_types=1);

use Jarvis\Controllers\AuthController as A;
use Jarvis\Controllers\ChatController as C;
use Jarvis\Controllers\DataController as D;
use Jarvis\Controllers\SystemController as S;
use Jarvis\Core\Router;

return static function (): Router {
    $r = new Router();
    $public = ['auth' => false];

    // ---- public ----
    $r->get('/health', [S::class, 'health'], $public + ['limit' => ['health', 60, 60]]);
    $r->get('/auth/status', [A::class, 'status'], $public + ['limit' => ['status', 120, 60]]);
    $r->post('/auth/setup', [A::class, 'setup'], $public + ['limit' => ['setup', 5, 900]]);
    $r->post('/auth/login', [A::class, 'login'], $public + ['limit' => ['login', 10, 900]]);

    // ---- account ----
    $r->post('/auth/logout', [A::class, 'logout']);
    $r->post('/auth/password', [A::class, 'changePassword'], ['limit' => ['password', 5, 900]]);
    $r->get('/auth/sessions', [A::class, 'sessions']);
    $r->delete('/auth/sessions/{id}', [A::class, 'revokeSession']);

    // ---- conversations ----
    $r->get('/conversations', [C::class, 'list']);
    $r->get('/conversations/{id}', [C::class, 'show']);
    $r->patch('/conversations/{id}', [C::class, 'rename']);
    $r->delete('/conversations/{id}', [C::class, 'delete']);
    $r->post('/chat', [C::class, 'send'], ['limit' => ['chat', 40, 60]]);
    $r->post('/conversations/{id}/actions', [C::class, 'actions'], ['limit' => ['chat', 40, 60]]);
    $r->post('/conversations/{id}/relay', [C::class, 'relay'], ['limit' => ['chat', 60, 60]]);
    $r->get('/ai/models', [C::class, 'models'], ['limit' => ['models', 20, 60]]);

    // ---- productivity ----
    $r->get('/tasks', [D::class, 'tasks']);
    $r->post('/tasks', [D::class, 'createTask']);
    $r->patch('/tasks/{id}', [D::class, 'updateTask']);
    $r->delete('/tasks/{id}', [D::class, 'deleteTask']);
    $r->get('/notes', [D::class, 'notes']);
    $r->post('/notes', [D::class, 'createNote']);
    $r->patch('/notes/{id}', [D::class, 'updateNote']);
    $r->delete('/notes/{id}', [D::class, 'deleteNote']);
    $r->get('/reminders', [D::class, 'reminders']);
    $r->get('/reminders/due', [D::class, 'dueReminders']);
    $r->post('/reminders', [D::class, 'createReminder']);
    $r->patch('/reminders/{id}', [D::class, 'updateReminder']);
    $r->delete('/reminders/{id}', [D::class, 'deleteReminder']);
    $r->get('/memories', [D::class, 'memories']);
    $r->post('/memories', [D::class, 'createMemory']);
    $r->patch('/memories/{id}', [D::class, 'updateMemory']);
    $r->delete('/memories/{id}', [D::class, 'deleteMemory']);

    // ---- files ----
    $r->get('/files', [S::class, 'files']);
    $r->post('/files', [S::class, 'upload']);
    $r->get('/files/{id}/download', [S::class, 'download']);
    $r->delete('/files/{id}', [S::class, 'deleteFile']);

    // ---- integrations & widgets ----
    $r->get('/settings', [S::class, 'getSettings']);
    $r->patch('/settings', [S::class, 'saveSettings']);
    $r->get('/weather', [S::class, 'weather'], ['limit' => ['weather', 30, 60]]);
    $r->get('/geocode', [S::class, 'geocode'], ['limit' => ['geocode', 20, 60]]);
    $r->get('/search', [S::class, 'search']);
    $r->get('/calendar', [S::class, 'calendar'], ['limit' => ['calendar', 30, 60]]);
    $r->get('/mail', [S::class, 'mail']);
    $r->get('/mail/{uid}', [S::class, 'mailMessage']);
    $r->get('/server/status', [S::class, 'serverStatus']);
    $r->get('/audit', [S::class, 'audit']);
    $r->post('/voice/speak', [S::class, 'speak']);
    $r->post('/voice/transcribe', [S::class, 'transcribe']);

    return $r;
};
