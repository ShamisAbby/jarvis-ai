# Security model

## Threats considered

1. Someone on the internet reaching https://jarvis.shamisaziz.com.
2. A malicious web page, email or document trying to instruct the AI (prompt injection).
3. A malicious website trying to talk to the Local Agent on `127.0.0.1`.
4. The AI itself making a harmful mistake.
5. Secrets leaking through Git, logs or the browser.

## Controls

**Accounts & sessions** — `api/src/Core/Auth.php`
* First account only with `SETUP_TOKEN` from the server config; setup is refused once a user exists.
* bcrypt hashes (`password_hash`), 10+ chars with letters and digits; constant-ish timing for unknown users.
* Lockout: 5 failures → 15 minutes. Login limited to 10 attempts / 15 min per IP.
* Session token: 32 random bytes, cookie `HttpOnly; Secure; SameSite=Strict`, only SHA-256 stored; 14-day expiry; password change signs out other devices; devices can be revoked.
* CSRF: per-session token required in `X-Jarvis-CSRF` for every non-GET request; foreign `Origin` headers rejected.

**API hygiene** — `Router.php`, `V.php`, `RateLimiter.php`
* Every input passes through typed validators with length limits; control characters stripped.
* 100% prepared statements; LIKE wildcards escaped.
* Rate limits per IP and per user (chat 40/min, uploads 30/h, TTS/STT 60/min…).
* Errors return a reference id; details go only to `storage/logs/app.log` with credentials redacted.

**Secrets**
* Server secrets live in `config.php` outside Git (`~/jarvis-data/` or `storage/`, both unreachable from the web).
* Secrets entered in Settings are AES-256-GCM encrypted with `APP_KEY`; the API reports only *set / not set*.
* CI fails if a secret-bearing file or credential-looking string is committed.
* GitHub Actions uses a dedicated deploy key stored as an encrypted secret; it is deleted from the runner after each job.

**AI safety**
* Untrusted content (web, email, documents, search) is wrapped in `<untrusted_content>` with an injection-scan notice; the system prompt forbids following instructions inside it.
* No AI tool can delete data or send messages. Reads are free; writes are limited to creating tasks/notes/reminders/memories (audited).
* Computer actions are *proposals*. Low risk (read system info, search file names) runs automatically; medium risk (open app/file/URL, music) needs a click; high risk (scripts, commands, power) needs a click **and** a native OS dialog.
* Tool loops are capped at 6 rounds per message.
* Outbound HTTP blocks private, loopback, link-local and metadata addresses, pins DNS, re-checks redirects.

**Local Agent** — `agent/src/`
* Binds to `127.0.0.1` only; checks `Host` (DNS rebinding) and `Origin` (allowlist), requires the pairing token (timing-safe compare).
* Re-classifies risk itself; ignores the browser's opinion.
* Files: only inside configured roots, symlinks resolved, credential locations refused (`~/.ssh`, `.env`, keychains, …).
* Commands: off by default; when on, no shell is used, metacharacters rejected, deny-list (sudo, rm -r, disk tools, curl|sh, keychain…), 60 s timeout, output capped.
* Every action appended to `~/.jarvis-agent/audit.log`.

**Web**
* Content-Security-Policy with no inline scripts and no third-party origins; HSTS; frame-ancestors none.
* Markdown from the AI is sanitised with DOMPurify (no images, iframes, forms); links open with `noopener`.

## Reporting

Private project — contact the owner directly.
