import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync, appendFileSync, statSync, renameSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const DIR = process.env.JARVIS_AGENT_HOME || join(homedir(), '.jarvis-agent')
const FILE = join(DIR, 'config.json')

const DEFAULTS = {
  port: 8787,
  // Origins allowed to call the agent from a browser.
  allowedOrigins: ['https://jarvis.shamisaziz.com', 'http://localhost:5173', 'http://127.0.0.1:5173'],
  // Folders Jarvis may search and open files in.
  fileRoots: ['~/Documents', '~/Desktop', '~/Downloads'],
  // Pre-approved scripts: name -> { command: [argv...], cwd?, description? }
  scripts: {
    'disk-usage': { command: ['df', '-h'], description: 'Show disk usage' },
    'top-processes': { command: ['ps', '-Ao', 'pid,pcpu,pmem,comm', '-r'], description: 'Busiest processes' },
  },
  // Free-form shell commands (still approved per command, deny-listed, no shell features).
  allowCommands: false,
  commandCwd: '~',
  // Country code added to local numbers like 0772… when messaging (Tanzania = 255).
  defaultCountryCode: '255',
  // Free-form AppleScript (each script is still shown to you in a native dialog).
  allowAppleScript: false,
  // Local language model (Ollama or the OpenJarvis server — both speak the OpenAI API).
  llm: { baseUrl: 'http://127.0.0.1:11434/v1', model: 'llama3.2', engine: 'openai-compatible' },
}

const expand = (p) => (typeof p === 'string' && p.startsWith('~') ? join(homedir(), p.slice(1)) : p)

export function loadConfig() {
  if (!existsSync(DIR)) mkdirSync(DIR, { recursive: true, mode: 0o700 })
  let cfg = {}
  if (existsSync(FILE)) {
    cfg = JSON.parse(readFileSync(FILE, 'utf8'))
  }
  let changed = false
  if (!cfg.token) {
    cfg.token = randomBytes(24).toString('base64url')
    changed = true
  }
  for (const [k, v] of Object.entries(DEFAULTS)) {
    if (cfg[k] === undefined) {
      cfg[k] = v
      changed = true
    }
  }
  if (changed) {
    writeFileSync(FILE, JSON.stringify(cfg, null, 2), { mode: 0o600 })
    chmodSync(FILE, 0o600)
  }
  if (process.env.JARVIS_AGENT_PORT) cfg.port = Number(process.env.JARVIS_AGENT_PORT)
  return {
    ...cfg,
    file: FILE,
    fileRoots: cfg.fileRoots.map(expand),
    commandCwd: expand(cfg.commandCwd),
    scripts: Object.fromEntries(Object.entries(cfg.scripts || {}).map(([k, s]) => [k, { ...s, cwd: s.cwd ? expand(s.cwd) : undefined }])),
  }
}

export function audit(event, detail = {}) {
  const file = join(DIR, 'audit.log')
  try {
    if (existsSync(file) && statSync(file).size > 5_000_000) renameSync(file, file + '.1')
    appendFileSync(file, JSON.stringify({ ts: new Date().toISOString(), event, ...detail }) + '\n', { mode: 0o600 })
  } catch {
    /* never fail an action because logging failed */
  }
}
