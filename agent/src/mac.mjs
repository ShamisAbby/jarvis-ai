/**
 * macOS desktop automation for the Local Agent: Contacts lookup, WhatsApp
 * messages, quitting apps, typing and key presses, and (optionally) AppleScript.
 *
 * Safety:
 *  - User text is NEVER spliced into AppleScript source. Scripts are fixed and
 *    receive values through `on run argv`, so a contact name or message cannot
 *    inject commands.
 *  - Sending a message, typing, key presses and AppleScript are high risk: the
 *    agent shows a native confirmation dialog with the exact recipient/text.
 *  - Pressing Enter in WhatsApp, typing and key presses need macOS
 *    Accessibility permission for the app that runs the agent (Terminal, or
 *    node for the login item). Without it Jarvis prepares the message and
 *    tells you to press Enter yourself.
 */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { platform } from 'node:os'
import { PolicyError, scanCommandText } from './policy.mjs'

const isMac = platform() === 'darwin'
const needMac = () => {
  if (!isMac) throw new PolicyError('This action is available on macOS only.', 501)
}

/** Run a fixed AppleScript with arguments passed as argv (never interpolated). */
export function osa(script, args = [], timeout = 30000) {
  return new Promise((resolve, reject) => {
    execFile('osascript', ['-e', script, ...args.map(String)], { timeout, maxBuffer: 1_000_000 }, (err, stdout, stderr) => {
      if (err) {
        const msg = String(stderr || err.message)
        if (/-1743|not authori[sz]ed|Not authorised to send Apple events/i.test(msg)) {
          return reject(new PolicyError('macOS blocked Jarvis from controlling that app. Allow it in System Settings → Privacy & Security → Automation (for Terminal or node).', 403))
        }
        if (/-1719|-25211|assistive access|not allowed to send keystrokes/i.test(msg)) {
          return reject(new PolicyError('ACCESSIBILITY', 403))
        }
        return reject(new Error(msg.trim().slice(0, 500)))
      }
      resolve(String(stdout).trim())
    })
  })
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ACCESSIBILITY_HELP = 'To let Jarvis press keys for you, open System Settings → Privacy & Security → Accessibility and switch on Terminal (or "node" if the agent starts at login), then restart the agent.'

// ---------------------------------------------------------------- contacts

const FIND_CONTACT = `
on run argv
  set q to item 1 of argv
  set out to ""
  tell application "Contacts"
    set found to (every person whose name contains q)
    repeat with p in found
      set nm to name of p
      repeat with ph in phones of p
        set out to out & nm & tab & (label of ph as text) & tab & (value of ph) & linefeed
      end repeat
    end repeat
  end tell
  return out
end run`

/** Search the Mac's Contacts app by name. Returns [{name, label, phone}]. */
export async function findContact(name) {
  needMac()
  const q = String(name || '').trim()
  if (q.length < 2 || q.length > 80) throw new PolicyError('Give at least 2 characters of the name.', 400)
  const raw = await osa(FIND_CONTACT, [q], 30000)
  return raw.split('\n').filter(Boolean).slice(0, 20).map((line) => {
    const [n, label, phone] = line.split('\t')
    return { name: n, label: (label || '').replace(/[_$!<>]/g, '').trim(), phone: (phone || '').trim() }
  })
}

/** Digits only, in international format. Local numbers get the default country code. */
export function normalizePhone(raw, countryCode = '255') {
  let s = String(raw || '').replace(/[^\d+]/g, '')
  if (s.startsWith('+')) s = s.slice(1)
  else if (s.startsWith('00')) s = s.slice(2)
  else if (s.startsWith('0')) s = countryCode + s.slice(1)
  if (!/^\d{8,15}$/.test(s)) throw new PolicyError(`"${raw}" is not a valid phone number.`, 400)
  return s
}

/** Work out who to message: a phone number, or a unique contact match. */
export async function resolveRecipient(p, cfg) {
  const to = String(p.to || '').trim()
  const phone = String(p.phone || '').trim()
  const cc = String(cfg.defaultCountryCode || '255')
  if (phone) return { name: to || phone, phone: normalizePhone(phone, cc) }
  if (/^\+?[\d\s()-]{8,}$/.test(to)) return { name: to, phone: normalizePhone(to, cc) }
  if (!to) throw new PolicyError('Who should the message go to?', 400)
  const matches = await findContact(to)
  const mobiles = matches.filter((m) => m.phone)
  if (!mobiles.length) throw new PolicyError(`No contact named "${to}" with a phone number was found in Contacts. Ask for the number instead.`, 404)
  const people = [...new Set(mobiles.map((m) => m.name))]
  const exact = mobiles.filter((m) => m.name.toLowerCase() === to.toLowerCase())
  const pool = exact.length ? exact : people.length === 1 ? mobiles : null
  if (!pool) {
    throw new PolicyError(`Several contacts match "${to}": ${people.slice(0, 8).join(', ')}. Ask which one.`, 409)
  }
  const pick = pool.find((m) => /mobile|iphone|whatsapp|cell/i.test(m.label)) || pool[0]
  if (new Set(pool.map((m) => m.phone)).size > 1 && !/mobile|iphone|whatsapp|cell/i.test(pick.label)) {
    throw new PolicyError(`${pick.name} has several numbers: ${pool.map((m) => `${m.label || 'phone'} ${m.phone}`).join(', ')}. Ask which one.`, 409)
  }
  return { name: pick.name, phone: normalizePhone(pick.phone, cc) }
}

// ---------------------------------------------------------------- WhatsApp

const WHATSAPP_APPS = ['/Applications/WhatsApp.app', '/Applications/WhatsApp Desktop.app']

const PRESS_RETURN_IN = `
on run argv
  set appName to item 1 of argv
  tell application appName to activate
  delay 0.6
  tell application "System Events"
    tell process appName to set frontmost to true
    key code 36
  end tell
end run`

/**
 * Open WhatsApp on the chat with the message typed in, then press Enter.
 * `confirm` is the native dialog: the recipient and text are shown exactly.
 */
export async function whatsappSend(p, cfg, confirm) {
  needMac()
  const text = String(p.message || '').trim()
  if (!text) throw new PolicyError('The message is empty.', 400)
  if (text.length > 4000) throw new PolicyError('The message is too long (max 4000 characters).', 400)
  const who = await resolveRecipient(p, cfg)
  const ok = await confirm('Jarvis wants to send a WhatsApp message', `To: ${who.name} (+${who.phone})\n\n${text}\n\nSend this message?`)
  if (!ok) return { status: 'denied', output: 'Declined in the confirmation dialog on the computer.' }

  const app = WHATSAPP_APPS.find((a) => existsSync(a))
  const query = `phone=${who.phone}&text=${encodeURIComponent(text)}`
  if (!app) {
    // No desktop app: WhatsApp Web in the browser; the user presses send there.
    await new Promise((res, rej) => execFile('open', [`https://web.whatsapp.com/send?${query}`], (e) => (e ? rej(e) : res())))
    return { status: 'done', output: `WhatsApp Desktop is not installed, so I opened WhatsApp Web with the message to ${who.name} ready. Press Enter there to send it.` }
  }
  await new Promise((res, rej) => execFile('open', [`whatsapp://send?${query}`], (e) => (e ? rej(e) : res())))
  await sleep(Number(cfg.whatsappDelayMs) || 3500) // let the chat open and the text load
  try {
    await osa(PRESS_RETURN_IN, ['WhatsApp'])
  } catch (e) {
    if (e instanceof PolicyError && e.message === 'ACCESSIBILITY') {
      return { status: 'done', output: `The message to ${who.name} is typed in WhatsApp but not sent: press Enter in WhatsApp to send it. ${ACCESSIBILITY_HELP}` }
    }
    throw e
  }
  return { status: 'done', output: `Sent to ${who.name} (+${who.phone}) on WhatsApp.` }
}

// ---------------------------------------------------------------- apps & keys

export async function quitApp(name) {
  needMac()
  await osa('on run argv\n tell application (item 1 of argv) to quit\nend run', [name])
  return `Closed ${name}.`
}

const TYPE_TEXT = `
on run argv
  tell application "System Events" to keystroke (item 1 of argv)
end run`

export async function typeText(text) {
  needMac()
  const t = String(text || '')
  if (!t || t.length > 2000) throw new PolicyError('Text must be 1–2000 characters.', 400)
  try {
    await osa(TYPE_TEXT, [t])
  } catch (e) {
    if (e instanceof PolicyError && e.message === 'ACCESSIBILITY') throw new PolicyError(ACCESSIBILITY_HELP, 403)
    throw e
  }
  return 'Typed the text into the front app.'
}

const KEY_CODES = { return: 36, enter: 36, tab: 48, space: 49, delete: 51, backspace: 51, escape: 53, esc: 53, left: 123, right: 124, down: 125, up: 126, home: 115, end: 119, pageup: 116, pagedown: 121, f5: 96 }
const MODS = { cmd: 'command down', command: 'command down', shift: 'shift down', alt: 'option down', option: 'option down', ctrl: 'control down', control: 'control down' }

/** "cmd+shift+n", "return", "cmd+t" … one shortcut per call. */
export async function pressKeys(combo) {
  needMac()
  const parts = String(combo || '').toLowerCase().split('+').map((s) => s.trim()).filter(Boolean)
  if (!parts.length || parts.length > 4) throw new PolicyError('Give one shortcut like "cmd+t" or "return".', 400)
  const key = parts.pop()
  const mods = parts.map((m) => MODS[m] || (() => { throw new PolicyError(`Unknown modifier "${m}".`, 400) })())
  if (key === 'q' && mods.includes('command down') && mods.includes('option down')) throw new PolicyError('Force-quit shortcuts are not allowed.', 403)
  const using = mods.length ? ` using {${mods.join(', ')}}` : ''
  const script = KEY_CODES[key] !== undefined
    ? `tell application "System Events" to key code ${KEY_CODES[key]}${using}`
    : /^[a-z0-9,./;'\-=[\]`]$/.test(key)
      ? `on run argv\n tell application "System Events" to keystroke (item 1 of argv)${using}\nend run`
      : null
  if (!script) throw new PolicyError(`Unknown key "${key}".`, 400)
  try {
    await osa(script, KEY_CODES[key] !== undefined ? [] : [key])
  } catch (e) {
    if (e instanceof PolicyError && e.message === 'ACCESSIBILITY') throw new PolicyError(ACCESSIBILITY_HELP, 403)
    throw e
  }
  return `Pressed ${combo}.`
}

/** Free AppleScript (off unless "allowAppleScript": true). Each run is confirmed natively showing the script. */
export async function runAppleScript(script, cfg) {
  needMac()
  if (!cfg.allowAppleScript) throw new PolicyError('AppleScript is disabled. Set "allowAppleScript": true in ~/.jarvis-agent/config.json to allow it (each script still asks you).')
  const s = String(script || '')
  if (!s.trim() || s.length > 5000) throw new PolicyError('Script must be 1–5000 characters.', 400)
  if (/administrator privileges|with password/i.test(s)) throw new PolicyError('Scripts that ask for administrator rights are not allowed.')
  scanCommandText(s)
  const out = await osa(s, [], 60000)
  return out.slice(0, 20000) || 'Done.'
}
