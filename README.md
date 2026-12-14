# J.A.R.V.I.S. — Personal AI Assistant

Shamis Aziz's personal AI assistant: a futuristic voice-first HUD that chats, remembers, plans the day, manages tasks, notes and reminders, reads the calendar and email, searches the web, and — through a small agent on the Mac — monitors and operates the computer with explicit approval.

**Live:** https://jarvis.shamisaziz.com · **Repo:** https://github.com/ShamisAbby/jarvis-ai

This project merges the two earlier prototypes — **Jarvis 01** (Stanford's OpenJarvis framework) and **Jarvis 02** (adewaskar's J.A.R.V.I.S. HUD + Claude Code bridge). See [docs/MERGE-NOTES.md](docs/MERGE-NOTES.md) for what came from where.

---

## Architecture

```
 Browser (web/)                    Hostinger (api/ + MySQL)             Your Mac (agent/)
 ┌──────────────────────────┐ HTTPS ┌──────────────────────────────┐    ┌────────────────────────────┐
 │ React HUD, reactor core  │──────▶│ PHP 8.2 API  /api/*           │    │ Jarvis Local Agent (Node)   │
 │ voice in/out, waveform   │       │ auth · sessions · CSRF · rate │    │ 127.0.0.1:8787 only         │
 │ chat, tasks, notes, …    │       │ AI providers + tool loop      │    │ system stats · open apps    │
 │ approval cards           │◀──────│ tasks/notes/reminders/memory  │    │ files · scripts · power     │
 │                          │       │ web search · weather · iCal   │    │ local LLM (Ollama/OpenJarvis│
 │                          │──────────────── localhost (paired) ──────▶│  / Claude Code login)       │
 └──────────────────────────┘       └──────────────────────────────┘    └────────────────────────────┘
```

* **web/** — React 19 + Vite + TypeScript. Installable as a desktop app (PWA). No external CDNs.
* **api/** — Plain PHP 8.2 (no Composer), PDO MySQL (SQLite for dev/tests). Runs on shared hosting.
* **agent/** — Node 20+ program for your computer. The *only* component that can touch the machine.

Hostinger shared hosting runs PHP but not long-lived Node or Python processes and disables `exec()`, which is why the server part is PHP and everything that needs the computer lives in the Local Agent.

## Features

| Area | What works |
|---|---|
| Conversation | Multi-turn chat with context, conversation history & search, rename/delete |
| AI providers | Anthropic Claude, OpenAI, Google Gemini, OpenRouter, or **local** models (Ollama / OpenJarvis server / your Claude Code login via the agent). Model list loaded from your key. |
| Personality | Assistant name, how it addresses you, personality, custom instructions, accent colour |
| Memory | Long-term facts the AI saves (“remember…”) and you can edit; injected into every conversation |
| Voice | Speech-to-text (Web Speech API, or server Whisper/ElevenLabs fallback), text-to-speech (browser voice, ElevenLabs, OpenAI), live waveform, barge-in, Esc to stop, Space to talk, optional “Hey Jarvis” wake word |
| Productivity | Tasks (priority, due dates), notes (tags, pin, search), reminders (spoken + desktop notifications), daily briefing & planning |
| Documents | Upload PDF/Word/Excel/text/CSV/JSON/images; Jarvis reads and summarises them |
| Calendar | Read-only from private iCal URLs (Google, iCloud, Outlook), recurring events |
| Email | Read-only IMAP (Gmail with App Password, Hostinger mail…); summaries and reply drafts — never sends |
| Web | Web search (Tavily / Brave, or keyless DuckDuckGo/Wikipedia), page reading, weather (Open-Meteo), world time |
| Computer (agent) | Live CPU/RAM/disk/network/battery/uptime, file search, open apps/files/URLs, music control, approved scripts, optional commands, lock/sleep/restart/shutdown |
| Security | See below and [docs/SECURITY.md](docs/SECURITY.md) |

## Security summary

* Single-owner account; first account requires a server-side **setup token**. Passwords hashed (bcrypt), 10+ chars, account lockout after 5 failures, per-IP rate limits.
* Sessions: random 256-bit token in an `HttpOnly; Secure; SameSite=Strict` cookie (only its SHA-256 stored), CSRF header on every change, Origin checks, list/revoke devices.
* API keys and mail passwords entered in Settings are **AES-256-GCM encrypted** in the database and never returned to the browser.
* All input validated; all SQL parameterised; uploads type-checked by content, stored outside the public path.
* Web pages, emails, documents and search results are wrapped as *untrusted* content and scanned for prompt injection before the model sees them; outbound fetches are SSRF-protected.
* The AI has **no tool that deletes data or sends messages**. Computer actions are proposed, shown as approval cards, and re-validated by the agent. High-risk ones (scripts, commands, power) also need a **native macOS confirmation dialog** a web page cannot click.
* Audit log of sign-ins, settings changes, every proposed/approved/denied action.
* Strict CSP, HSTS, no secrets in the repo (CI fails if one appears).

---

## Local development

Requirements: PHP 8.2+ (pdo_sqlite, curl, mbstring), Node.js 20+.

```bash
git clone https://github.com/ShamisAbby/jarvis-ai.git && cd jarvis-ai

# 1. API config for local use (git-ignored)
cat > api/config.local.php <<'PHP'
<?php return [
  'APP_ENV' => 'development', 'APP_URL' => 'http://localhost:5173',
  'APP_KEY' => '<output of: openssl rand -hex 32>',
  'DB_DRIVER' => 'sqlite', 'DB_PATH' => __DIR__ . '/../storage/jarvis.sqlite',
  'SETUP_TOKEN' => 'local-setup',
];
PHP

# 2. API on :8080
php -S 127.0.0.1:8080 api/dev-router.php

# 3. Web app with hot reload on :5173 (proxies /api to :8080)
cd web && npm install && npm run dev
```

Open http://localhost:5173, enter setup token `local-setup` and create your account. Add an AI key in **Settings → AI**.

### Tests

```bash
php api/tests/run.php            # 61 API tests (auth, CSRF, validation, tool loop, approvals, security helpers…)
cd agent && npm test              # agent policy + HTTP gate tests
cd web && npm run build           # type-check + production build
```

## The Local Agent (computer control)

On your Mac:

```bash
cd jarvis-ai/agent
npm install            # once
npm start              # or double-click "Start Jarvis Agent.command" in the project folder
bash install-autostart.sh   # optional: start automatically at login
```

It prints a **pairing token**. In Jarvis open **Settings → Computer**, paste it and press *Save & connect*. Chrome may ask to allow access to devices on your local network — allow it for jarvis.shamisaziz.com.

Agent settings live in `~/.jarvis-agent/config.json`:

```jsonc
{
  "fileRoots": ["~/Documents", "~/Desktop", "~/Downloads"],   // where file search/open may look
  "scripts": { "backup-sites": { "command": ["bash", "/Users/macbookpro/scripts/backup.sh"], "description": "Back up websites" } },
  "allowCommands": false,       // true = Jarvis may propose free-form commands (each still needs both approvals)
  "llm": { "engine": "openai-compatible", "baseUrl": "http://127.0.0.1:11434/v1", "model": "llama3.2" }
}
```

* **Ollama**: install from ollama.com, `ollama pull llama3.2`, then choose *Local model* in Settings → AI.
* **OpenJarvis** (Jarvis 01): run `jarvis serve` and set `baseUrl` to its address (OpenAI-compatible `/v1`).
* **Claude Code** (Jarvis 02's brain): `npm install @anthropic-ai/claude-agent-sdk` in `agent/`, log in with `claude`, set `"engine": "claude-code"`.

Audit log of agent actions: `~/.jarvis-agent/audit.log`.

---

## Deployment (GitHub → Hostinger)

Every push to `main` runs `.github/workflows/deploy.yml`:

1. **Tests** — PHP 8.2 API tests, agent tests, web type-check/build, secret scan. Nothing deploys if anything fails.
2. **Build** — builds the web app and assembles the release (`deploy/build-release.sh`).
3. **Publish** — commits the built release to the **`production`** branch (always).
4. **Deploy over SSH** *(once the deploy key is set up)* — uploads the release to `~/jarvis-app/releases/<id>`, runs migrations, syncs it into `domains/shamisaziz.com/public_html/jarvis-ai`, health-checks https://jarvis.shamisaziz.com/api/health and **rolls back automatically** if it fails. The last 5 releases are kept.

`storage/` on the server (config, generated secrets, uploads, logs) and files the deploy did not create are never touched. Database migrations also run automatically on the first request after a deploy.

**Manual rollback:** GitHub → Actions → *Deploy to Hostinger* → *Run workflow* → `rollback_to` = `previous` (or a release id).

### Turn on fully automatic deploys (one step, on your Mac)

```bash
bash deploy/setup-deploy-key.sh
```

It creates `~/.ssh/jarvis_deploy`, authorises it on Hostinger (asks for your SSH password once) and saves it as the GitHub secret `HOSTINGER_SSH_KEY` (+ `HOSTINGER_KNOWN_HOSTS`) using the `gh` CLI — or tells you exactly what to paste in GitHub → Settings → Secrets and variables → Actions. From then on every push to `main` goes live by itself.

*Without the key*, the site can still be updated from the `production` branch: hPanel → Websites → jarvis.shamisaziz.com → **Git** → the repository `https://github.com/ShamisAbby/jarvis-ai.git`, branch `production` → **Deploy** (or enable its auto-deployment webhook).

### First-time server setup (already done for jarvis.shamisaziz.com)

* MySQL database `u713307449_jarvis` (hPanel → Databases).
* `public_html/jarvis-ai/storage/config.php` holds the database credentials (template: [deploy/config.example.php](deploy/config.example.php)). `~/jarvis-data/config.php` is also supported and preferred if you have SSH.
* `APP_KEY` (encrypts stored API keys) and `SETUP_TOKEN` are **generated on the server** on first run into `storage/secrets.php` (mode 600). Back this file up and never change `APP_KEY`.
* To create your account: open hPanel → File Manager → `public_html/jarvis-ai/storage/secrets.php`, copy `SETUP_TOKEN`, then open https://jarvis.shamisaziz.com and fill in the setup form. The token is useless once the account exists.

### Server facts (checked)

* Plan: Hostinger shared hosting (LiteSpeed), user `u713307449`, SSH on port 65002.
* PHP 8.2 (web), extensions used: pdo_mysql, curl, openssl, mbstring, intl, zip, fileinfo, imap.
* `exec`, `shell_exec`, `proc_open` are disabled — by design nothing in the API needs them.
* No persistent Node.js process — the Node part runs on your own computer as the Local Agent.

## Project layout

```
api/            PHP API (index.php front controller, src/, migrations/, tests/)
web/            React app (src/components, src/lib)
agent/          Local Agent (src/, test/, install-autostart.sh)
Start Jarvis Agent.command            double-click to run the agent (copies the pairing token, opens Jarvis)
Start Jarvis Agent at Login.command   double-click once to start the agent automatically at login
deploy/         release build, remote deploy/rollback, config template, deploy-key setup
docs/           architecture, security, merge notes
.github/        CI and deployment workflows
```
