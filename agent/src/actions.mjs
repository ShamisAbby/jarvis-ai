import { execFile } from 'node:child_process'
import { readdir } from 'node:fs/promises'
import { homedir, platform } from 'node:os'
import { join } from 'node:path'
import { checkAppName, checkPath, checkScript, checkUrl, existing, PolicyError, splitCommand, isSecretPath } from './policy.mjs'
import { systemInfo } from './system.mjs'
import { findContact, pressKeys, quitApp, runAppleScript, typeText, whatsappSend } from './mac.mjs'

const OS = platform()
const MAX_OUTPUT = 20000

function run(file, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: opts.timeout ?? 60000, maxBuffer: 2_000_000, cwd: opts.cwd, shell: false, windowsHide: true }, (err, stdout, stderr) => {
      const out = (String(stdout) + (stderr ? '\n' + String(stderr) : '')).trim().slice(0, MAX_OUTPUT)
      if (err && err.killed) return reject(new Error('Timed out.'))
      if (err && opts.allowFail !== true) return reject(new Error(out || err.message))
      resolve({ code: err?.code ?? 0, output: out })
    })
  })
}

const openTarget = (target) =>
  OS === 'darwin' ? run('open', [target]) : OS === 'win32' ? run('cmd', ['/c', 'start', '""', target]) : run('xdg-open', [target])

async function searchFiles(query, roots, limit = 25) {
  if (typeof query !== 'string' || query.trim().length < 2) throw new PolicyError('Search needs at least 2 characters.', 400)
  const q = query.toLowerCase()
  const results = []
  let visited = 0
  const skip = new Set(['node_modules', '.git', 'Library', '.Trash', 'vendor', '__pycache__', '.venv', 'dist', 'build'])
  async function walk(dir, depth) {
    if (results.length >= limit || visited > 40000 || depth > 7) return
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (results.length >= limit) return
      visited++
      if (e.name.startsWith('.') || skip.has(e.name)) continue
      const full = join(dir, e.name)
      if (isSecretPath(full)) continue
      if (e.name.toLowerCase().includes(q)) results.push({ path: full, type: e.isDirectory() ? 'folder' : 'file' })
      if (e.isDirectory()) await walk(full, depth + 1)
    }
  }
  for (const root of roots) await walk(root, 0)
  return { query, results, scanned: visited }
}

const MEDIA = {
  play: 'play', pause: 'pause', next: 'next track', previous: 'previous track',
}

async function power(action) {
  if (OS !== 'darwin') throw new PolicyError('Power controls are implemented for macOS only.', 501)
  switch (action) {
    case 'lock':
      return run('pmset', ['displaysleepnow'])
    case 'sleep':
      return run('pmset', ['sleepnow'])
    case 'restart':
      return run('osascript', ['-e', 'tell application "System Events" to restart'])
    case 'shutdown':
      return run('osascript', ['-e', 'tell application "System Events" to shut down'])
    default:
      throw new PolicyError('Unknown power action.', 400)
  }
}

/** Execute one already-approved action. Every argument is re-validated here. */
export async function execute(type, params, cfg, confirm) {
  const p = params && typeof params === 'object' ? params : {}
  switch (type) {
    case 'system_info':
      return systemInfo()
    case 'search_files':
      return searchFiles(p.query, cfg.fileRoots, Math.min(Number(p.limit) || 25, 100))
    case 'list_scripts':
      return Object.entries(cfg.scripts).map(([name, s]) => ({ name, description: s.description || s.command.join(' ') }))
    case 'open_app': {
      const name = checkAppName(p.name)
      if (OS === 'darwin') await run('open', ['-a', name])
      else if (OS === 'win32') await run('cmd', ['/c', 'start', '""', name])
      else await run('gtk-launch', [name])
      return `Opened ${name}.`
    }
    case 'open_url': {
      const url = checkUrl(p.url)
      await openTarget(url)
      return `Opened ${url}.`
    }
    case 'open_file': {
      const path = existing(checkPath(String(p.path || ''), cfg.fileRoots))
      await openTarget(path)
      return `Opened ${path}.`
    }
    case 'media_control': {
      const cmd = MEDIA[p.action]
      if (!cmd) throw new PolicyError('Unknown media action.', 400)
      if (OS !== 'darwin') throw new PolicyError('Media control is implemented for macOS (Music app).', 501)
      await run('osascript', ['-e', `tell application "Music" to ${cmd}`])
      return `Music: ${p.action}.`
    }
    case 'run_script': {
      const s = checkScript(p.name, cfg.scripts)
      const r = await run(s.command[0], s.command.slice(1), { cwd: s.cwd || homedir(), timeout: (s.timeoutSec || 120) * 1000, allowFail: true })
      return { exit_code: r.code, output: r.output }
    }
    case 'run_command': {
      if (!cfg.allowCommands) throw new PolicyError('Free-form commands are disabled. Set "allowCommands": true in ~/.jarvis-agent/config.json, or add an approved script instead.')
      const argv = splitCommand(p.command)
      const cwd = p.cwd ? checkPath(String(p.cwd), [...cfg.fileRoots, cfg.commandCwd]) : cfg.commandCwd
      const r = await run(argv[0], argv.slice(1), { cwd, timeout: 60000, allowFail: true })
      return { exit_code: r.code, output: r.output }
    }
    case 'power':
      await power(p.action)
      return `${p.action} requested.`
    case 'find_contact':
      return findContact(p.name)
    case 'quit_app':
      return quitApp(checkAppName(p.name))
    case 'whatsapp_send':
      return whatsappSend(p, cfg, confirm)
    case 'type_text':
      return typeText(p.text)
    case 'press_keys':
      return pressKeys(p.keys)
    case 'run_applescript':
      return runAppleScript(p.script, cfg)
    default:
      throw new PolicyError(`Unknown action "${type}".`, 400)
  }
}
