# How Jarvis 01 and Jarvis 02 were merged

Both originals are archived untouched in `~/Documents/Jarvis AI/_backups/` (node_modules excluded).

## What the two projects were

| | Jarvis 01 | Jarvis 02 |
|---|---|---|
| Origin | OpenJarvis (Stanford, Apache-2.0) — 2,240 files | adewaskar/jarvis (MIT) — ~80 source files, locally modified |
| Stack | Python 3.11 + Rust + Tauri desktop + React chat UI | React + Three.js HUD (Vite) + Node "bridge" |
| Brain | Local models (Ollama, llama.cpp…), cloud fallback, its own agents, evals, learning loop | Claude Code run headless through the Claude Agent SDK |
| Strengths | Security modules (injection scanner, credential stripper, SSRF guard, audit), OpenAI-compatible server, local-first engines | Voice loop, holographic look, a careful permission gate for tools, credential-path denylist |
| Weaknesses for this goal | A research framework — huge, needs Python + Rust + persistent server; can't run on shared hosting | Runs only on localhost; no accounts, no persistence of tasks/notes; depends on Claude Code being installed |

Neither could run on the production host (Hostinger shared hosting: PHP 8.2, no persistent Node/Python, `exec` disabled).

## What was kept, and where it went

| Taken from | Now in | Notes |
|---|---|---|
| 01 `security/injection_scanner.py` | `api/src/Security/InjectionScanner.php` | Patterns ported; used on every web page, email, document and search result |
| 01 `security/credential_stripper.py` | `api/src/Security/CredentialStripper.php` | Extended (Anthropic/Google keys, private keys); used on logs and audit |
| 01 `security/ssrf.py` | `api/src/Security/HttpClient.php` | Private-range checks + DNS pinning + per-hop redirect checks |
| 01 OpenAI-compatible server (`jarvis serve`) | `agent/src/llm.mjs` | Selectable as the local model engine |
| 01 multi-engine idea (cloud + local) | `api/src/Ai/*Provider.php`, "local" relay | Anthropic, OpenAI, Gemini, OpenRouter, local |
| 01 audit trail idea | `audit_log` table, `~/.jarvis-agent/audit.log` | |
| 02 `bridge/policy.mjs` (credential dirs/files, deny-by-default) | `agent/src/policy.mjs` | Re-shaped around Jarvis' own actions |
| 02 Claude Code via Agent SDK | `agent/src/llm.mjs` (`engine: claude-code`) | Claude Code's own tools are disabled; actions go through Jarvis approvals |
| 02 HUD look, voice states, barge-in, Space-to-talk | `web/src/components/Core.tsx`, `Wave.tsx`, `lib/speech.ts`, `lib/voiceControl.ts` | Rebuilt in Canvas 2D (lighter, works on phones) to match the reference image |
| 02 Host-header / Origin checks (DNS-rebinding defence) | `agent/src/server.mjs` | Plus pairing token and Private-Network-Access headers |

## What was dropped, and why

* OpenJarvis evals, benchmarks, learning loop, Rust crates, Tauri desktop shell, channel bridges (Telegram, etc.), mining, telemetry (PostHog) — research tooling, not needed for a personal assistant; the PWA gives the desktop-app experience.
* Jarvis 02 gesture/camera control (MediaPipe hands), Kokoro in-browser TTS, Whisper-in-browser models, Chrome DevTools control, ElevenLabs MCP plumbing — heavy (34 MB of WASM) and tied to localhost; replaced by Web Speech + optional ElevenLabs/OpenAI voices through the API.
* Jarvis 02 "full access" mode (Claude Code with Bash/Write on the whole home folder) — replaced by explicit, per-action approvals with a native confirmation for anything risky.
