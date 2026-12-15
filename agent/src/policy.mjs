/**
 * What the Local Agent may do, decided in one place. The browser's approval
 * is necessary but never sufficient: the agent re-checks every request here
 * and classifies risk itself, so a compromised web page cannot talk it into
 * more than this file allows.
 *
 * Credential locations and the path/denylist rules are carried over from the
 * Jarvis 02 bridge policy (bridge/policy.mjs).
 */
import { realpathSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, isAbsolute, relative, resolve, sep } from 'node:path'

/** Risk is decided here, not by the caller. */
export const RISK = {
  system_info: 'low',
  search_files: 'low',
  list_scripts: 'low',
  open_app: 'medium',
  open_url: 'medium',
  open_file: 'medium',
  media_control: 'medium',
  run_script: 'high',
  run_command: 'high',
  power: 'high',
  find_contact: 'medium',
  quit_app: 'medium',
  whatsapp_send: 'high',
  type_text: 'high',
  press_keys: 'high',
  run_applescript: 'high',
}

/** Actions that show their own, more specific native confirmation. */
export const SELF_CONFIRMING = new Set(['whatsapp_send'])

export const SECRET_DIRS = ['.ssh', '.gnupg', '.aws', '.azure', '.kube', '.docker', '.claude', '.config/gh', '.config/gcloud', '.jarvis-agent', 'Library/Keychains', 'Library/Cookies']
export const SECRET_FILES = /^(\.env(\..*)?|\.netrc|\.git-credentials|\.npmrc|\.pypirc|\.claude\.json|id_[a-z0-9_]+|.*\.(pem|key|p12|pfx|kdbx|keychain-db))$/i

export class PolicyError extends Error {
  constructor(message, status = 403) {
    super(message)
    this.status = status
  }
}

/** Resolve symlinks so ../ and links cannot escape an allowed root. */
function real(p) {
  try {
    return realpathSync(p)
  } catch {
    return resolve(p)
  }
}

function inside(child, parent) {
  const rel = relative(parent, child)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/** Throws unless `target` is inside an allowed root and is not a credential store. */
export function checkPath(target, roots) {
  if (typeof target !== 'string' || !isAbsolute(target)) throw new PolicyError('Path must be absolute.', 400)
  if (target.includes('\0')) throw new PolicyError('Invalid path.', 400)
  const r = real(target)
  const allowed = roots.map(real)
  if (!allowed.some((root) => inside(r, root))) {
    throw new PolicyError(`${target} is outside the folders Jarvis may use (${roots.join(', ')}).`)
  }
  if (isSecretPath(r)) throw new PolicyError(`${target} holds credentials and is off limits.`)
  return r
}

export function isSecretPath(p) {
  const home = homedir()
  const lower = p.toLowerCase()
  for (const d of SECRET_DIRS) {
    const full = (home + sep + d).toLowerCase()
    if (lower === full || lower.startsWith(full + sep)) return true
  }
  return p.split(sep).some((part) => SECRET_FILES.test(part))
}

export function checkUrl(url) {
  let u
  try {
    u = new URL(url)
  } catch {
    throw new PolicyError('Not a valid URL.', 400)
  }
  if (!['http:', 'https:'].includes(u.protocol)) throw new PolicyError('Only http(s) links can be opened.', 400)
  return u.toString()
}

/** Application names: letters, digits, spaces and . - _ & + ( ) only. */
export function checkAppName(name) {
  if (typeof name !== 'string' || !/^[\p{L}\p{N} ._\-&+()']{1,80}$/u.test(name) || name.includes('..')) {
    throw new PolicyError('That does not look like an application name.', 400)
  }
  return name.trim()
}

/**
 * Commands that are refused even after approval: destructive, privilege
 * escalation, disk/format, remote code piping, credential access.
 */
const DENY = [
  /(^|\s)sudo(\s|$)/, /(^|\s)su(\s|$)/, /(^|\s)doas(\s|$)/,
  /\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r|--recursive|-r)\b/i, /\brm\s+.*\s\/(\s|$)/, /\brmdir\b/,
  /\bmkfs/i, /\bdd\s+/, /\bdiskutil\s+(erase|partition|zero|secure)/i, /\bformat\s+[a-z]:/i,
  /\bchmod\s+(-R\s+)?[0-7]*7[0-7]{2}\s+\//, /\bchown\s+-R\b/,
  /(curl|wget)[^|]*\|\s*(sh|bash|zsh|python|node|perl)/i,
  /\bsecurity\s+(find|dump|export)/i, /\bkeychain/i,
  /\bshutdown\b/, /\breboot\b/, /\bhalt\b/, /\bkillall\b/, /\bpkill\b/, /\blaunchctl\s+(unload|remove|bootout)/,
  /\bcrontab\s+-r\b/, /:\(\)\s*\{\s*:\|:&\s*\};:/, />\s*\/dev\/(sd|disk|nvme)/,
  /\bhistory\s+-c\b/, /\bgit\s+push\s+.*--force/,
]

/** Refuse text that contains a deny-listed command (used for AppleScript). */
export function scanCommandText(text) {
  for (const re of DENY) if (re.test(text)) throw new PolicyError('That contains a command on the deny list and will not be run.')
  if (isSecretPath(text) || /\.ssh\/|\.env\b|keychain/i.test(text)) throw new PolicyError('Scripts may not touch credential files.')
}

/** Split a command line into argv (quotes respected). No shell is ever used. */
export function splitCommand(cmd) {
  if (typeof cmd !== 'string' || !cmd.trim() || cmd.length > 1000) throw new PolicyError('Empty or oversized command.', 400)
  if (/[;&|`$<>\n\\]/.test(cmd.replace(/'[^']*'|"[^"]*"/g, ''))) {
    throw new PolicyError('Pipes, redirects, chaining and substitutions are not allowed. Run one plain command.', 400)
  }
  for (const re of DENY) if (re.test(cmd)) throw new PolicyError('That command is on the deny list and will not be run.')
  const argv = []
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g
  let m
  while ((m = re.exec(cmd))) argv.push(m[1] ?? m[2] ?? m[3])
  if (isSecretPath(argv.join(' ')) || argv.some((a) => isSecretPath(a.startsWith('~') ? homedir() + a.slice(1) : a))) {
    throw new PolicyError('Commands may not touch credential files.')
  }
  return argv
}

export function checkScript(name, scripts) {
  if (typeof name !== 'string' || !Object.hasOwn(scripts, name)) {
    throw new PolicyError(`No approved script called "${name}". Add it to the agent config first.`, 404)
  }
  const s = scripts[name]
  if (!Array.isArray(s.command) || !s.command.length || !s.command.every((x) => typeof x === 'string')) {
    throw new PolicyError(`Script "${name}" must be configured as an argv array.`, 500)
  }
  return s
}

export function existing(p) {
  if (!existsSync(p)) throw new PolicyError(`${basename(p)} does not exist.`, 404)
  return p
}
