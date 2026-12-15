#!/usr/bin/env node
/**
 * Jarvis Local Agent — the only part of Jarvis that touches your computer.
 *
 * Listens on 127.0.0.1 only. Every request must:
 *   - be addressed to localhost (Host header check stops DNS rebinding),
 *   - come from an allowed Origin (your Jarvis site),
 *   - carry the pairing token printed at start-up.
 * Medium-risk actions need approval in the Jarvis UI; high-risk actions
 * additionally need you to click "Allow" in a native dialog on this machine.
 */
import { createServer } from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { audit, loadConfig } from './config.mjs'
import { RISK, SELF_CONFIRMING, PolicyError } from './policy.mjs'
import { execute } from './actions.mjs'
import { nativeConfirm } from './confirm.mjs'
import { systemInfo } from './system.mjs'
import * as llm from './llm.mjs'

export const VERSION = '1.1.0'

export function createAgent(cfg, deps = {}) {
  const confirm = deps.confirm ?? nativeConfirm
  const exec = deps.execute ?? execute
  const sysinfo = deps.systemInfo ?? systemInfo
  const tokenBuf = Buffer.from(cfg.token)
  const allowedHosts = new Set([`127.0.0.1:${cfg.port}`, `localhost:${cfg.port}`, `[::1]:${cfg.port}`])

  const authorized = (req) => {
    const h = String(req.headers.authorization || '')
    const given = Buffer.from(h.startsWith('Bearer ') ? h.slice(7) : '')
    return given.length === tokenBuf.length && timingSafeEqual(given, tokenBuf)
  }

  const send = (res, status, body, origin) => {
    const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
    if (origin) {
      headers['Access-Control-Allow-Origin'] = origin
      headers['Vary'] = 'Origin'
    }
    res.writeHead(status, headers)
    res.end(JSON.stringify(body))
  }

  const readBody = (req) =>
    new Promise((resolve, reject) => {
      let size = 0
      const chunks = []
      req.on('data', (c) => {
        size += c.length
        if (size > 2_000_000) {
          reject(new PolicyError('Request too large.', 413))
          req.destroy()
        } else chunks.push(c)
      })
      req.on('end', () => {
        try {
          resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {})
        } catch {
          reject(new PolicyError('Invalid JSON.', 400))
        }
      })
      req.on('error', reject)
    })

  return createServer(async (req, res) => {
    const origin = req.headers.origin
    const originOk = origin && cfg.allowedOrigins.includes(origin)
    if (!allowedHosts.has(String(req.headers.host || ''))) return send(res, 421, { error: 'Wrong host.' })
    if (origin && !originOk) return send(res, 403, { error: 'Origin not allowed.' })

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': origin || '',
        'Access-Control-Allow-Methods': 'GET, POST',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Allow-Private-Network': 'true',
        'Access-Control-Max-Age': '600',
        Vary: 'Origin',
      })
      return res.end()
    }
    const o = originOk ? origin : undefined
    const url = new URL(req.url || '/', 'http://localhost')
    try {
      if (url.pathname === '/health' && req.method === 'GET') {
        return send(res, 200, { agent: 'jarvis', version: VERSION }, o)
      }
      if (!authorized(req)) return send(res, 401, { error: 'Pairing token missing or wrong.' }, o)

      if (url.pathname === '/status' && req.method === 'GET') {
        return send(res, 200, await sysinfo(), o)
      }
      if (url.pathname === '/capabilities' && req.method === 'GET') {
        return send(res, 200, {
          version: VERSION, risk: RISK, allowCommands: !!cfg.allowCommands, fileRoots: cfg.fileRoots,
          scripts: Object.keys(cfg.scripts), llm: { engine: cfg.llm?.engine, model: cfg.llm?.model },
        }, o)
      }
      if (url.pathname === '/action' && req.method === 'POST') {
        const { type, params, approved } = await readBody(req)
        const risk = RISK[type]
        if (!risk) throw new PolicyError(`Unknown action "${type}".`, 400)
        if (risk !== 'low' && approved !== true) throw new PolicyError('This action needs your approval in Jarvis first.')
        if (risk === 'high' && !SELF_CONFIRMING.has(type)) {
          const ok = await confirm('Jarvis wants to act', `${describe(type, params)}\n\nAllow this?`)
          if (!ok) {
            audit('action.denied_native', { type, params })
            return send(res, 200, { status: 'denied', output: 'Declined in the confirmation dialog on the computer.' }, o)
          }
        }
        audit('action.run', { type, params, risk })
        try {
          const output = await exec(type, params, cfg, confirm)
          // self-confirming actions return {status, output} themselves
          if (output && typeof output === 'object' && 'status' in output && 'output' in output) {
            audit(`action.${output.status}`, { type })
            return send(res, 200, output, o)
          }
          audit('action.done', { type })
          return send(res, 200, { status: 'done', output }, o)
        } catch (e) {
          if (e instanceof PolicyError) audit('action.refused', { type, reason: e.message })
          else audit('action.failed', { type, error: e.message })
          return send(res, 200, { status: 'failed', output: e.message }, o)
        }
      }
      if (url.pathname === '/llm/chat' && req.method === 'POST') {
        return send(res, 200, { message: await llm.chat(cfg, await readBody(req)) }, o)
      }
      if (url.pathname === '/llm/models' && req.method === 'GET') {
        return send(res, 200, { models: await llm.models(cfg) }, o)
      }
      return send(res, 404, { error: 'Not found.' }, o)
    } catch (e) {
      const status = e instanceof PolicyError ? e.status : 500
      return send(res, status, { error: e.message }, o)
    }
  })
}

function describe(type, p = {}) {
  switch (type) {
    case 'run_command':
      return `Run command:\n${p.command}${p.cwd ? `\n(in ${p.cwd})` : ''}`
    case 'run_script':
      return `Run approved script: ${p.name}`
    case 'power':
      return `${String(p.action).toUpperCase()} this computer`
    case 'type_text':
      return `Type this into the front app:\n${String(p.text).slice(0, 600)}`
    case 'press_keys':
      return `Press the keys: ${p.keys}`
    case 'run_applescript':
      return `Run this AppleScript:\n${String(p.script).slice(0, 700)}`
    default:
      return `${type} ${JSON.stringify(p)}`
  }
}

// Run as a program (not when imported by tests). pathToFileURL encodes spaces,
// e.g. ".../Jarvis%20AI/...", so compare URLs the same way.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const cfg = loadConfig()
  const server = createAgent(cfg)
  server.listen(cfg.port, '127.0.0.1', () => {
    console.log(`\n  J.A.R.V.I.S. Local Agent ${VERSION}`)
    console.log(`  Listening on http://127.0.0.1:${cfg.port} (this computer only)`)
    console.log(`  Pairing token: ${cfg.token}`)
    console.log(`  Paste it into Jarvis → Settings → Computer. Config: ${cfg.file}`)
    console.log(`  Allowed sites: ${cfg.allowedOrigins.join(', ')}`)
    console.log(`  File roots: ${cfg.fileRoots.join(', ')}`)
    console.log(`  Free-form commands: ${cfg.allowCommands ? 'ON (each one asks you)' : 'off'}\n`)
  })
}
