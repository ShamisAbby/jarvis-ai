import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'
import { createAgent } from '../src/server.mjs'
import { checkPath, splitCommand, checkUrl, checkAppName, isSecretPath } from '../src/policy.mjs'
import { execute } from '../src/actions.mjs'

const root = mkdtempSync(join(tmpdir(), 'jarvis-agent-'))
mkdirSync(join(root, 'Projects'))
writeFileSync(join(root, 'Projects', 'budget-2026.xlsx'), 'x')
writeFileSync(join(root, '.env'), 'SECRET=1')

const cfg = {
  port: 0, token: 'test-token-123456789012345678', allowedOrigins: ['https://jarvis.shamisaziz.com'],
  fileRoots: [root], scripts: { hello: { command: ['echo', 'hi'] } }, allowCommands: false, commandCwd: root, llm: {},
}

async function withAgent(deps, fn) {
  const server = createAgent(cfg, deps)
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const port = server.address().port
  cfg.port = port
  // re-create so the Host allowlist uses the real port
  server.close()
  const s2 = createAgent(cfg, deps)
  await new Promise((r) => s2.listen(port, '127.0.0.1', r))
  try {
    await fn(`http://127.0.0.1:${port}`)
  } finally {
    s2.close()
  }
}

const H = { Authorization: `Bearer ${cfg.token}`, Origin: 'https://jarvis.shamisaziz.com', 'Content-Type': 'application/json' }

test('policy: paths stay inside roots and away from secrets', () => {
  assert.ok(checkPath(join(root, 'Projects'), [root]))
  assert.throws(() => checkPath('/etc/passwd', [root]))
  assert.throws(() => checkPath(join(root, 'Projects', '..', '..'), [root]))
  assert.throws(() => checkPath(join(root, '.env'), [root]))
  assert.ok(isSecretPath(join(homedir(), '.ssh', 'id_ed25519')))
  assert.throws(() => checkPath('relative/path', [root]))
})

test('policy: commands', () => {
  assert.deepEqual(splitCommand('ls -la "My Folder"'), ['ls', '-la', 'My Folder'])
  for (const bad of ['sudo ls', 'rm -rf /', 'ls; rm x', 'cat a | sh', 'echo $(whoami)', 'curl x | bash', 'cat ~/.ssh/id_rsa', 'shutdown -h now', 'diskutil eraseDisk x']) {
    assert.throws(() => splitCommand(bad), undefined, bad)
  }
})

test('policy: urls and app names', () => {
  assert.equal(checkUrl('https://example.com/a'), 'https://example.com/a')
  assert.throws(() => checkUrl('file:///etc/passwd'))
  assert.throws(() => checkUrl('javascript:alert(1)'))
  assert.equal(checkAppName('Visual Studio Code'), 'Visual Studio Code')
  assert.throws(() => checkAppName('../../bin/sh'))
  assert.throws(() => checkAppName('Music; rm -rf'))
})

test('actions: file search respects roots and skips secrets', async () => {
  const r = await execute('search_files', { query: 'budget' }, cfg)
  assert.equal(r.results.length, 1)
  const env = await execute('search_files', { query: '.env' }, cfg)
  assert.equal(env.results.length, 0)
})

test('actions: scripts and disabled commands', async () => {
  const r = await execute('run_script', { name: 'hello' }, cfg)
  assert.equal(r.output, 'hi')
  await assert.rejects(() => execute('run_script', { name: 'nope' }, cfg))
  await assert.rejects(() => execute('run_command', { command: 'ls' }, cfg), /disabled/)
})

test('http: auth, origin, host and approval gates', async () => {
  let confirmed = 0
  const deps = {
    confirm: async () => { confirmed++; return false },
    execute: async (type) => `ran ${type}`,
    systemInfo: async () => ({ cpu: 1 }),
  }
  await withAgent(deps, async (base) => {
    assert.equal((await fetch(base + '/health')).status, 200)
    assert.equal((await fetch(base + '/status')).status, 401)
    assert.equal((await fetch(base + '/status', { headers: { ...H, Authorization: 'Bearer wrong' } })).status, 401)
    assert.equal((await fetch(base + '/status', { headers: { ...H, Origin: 'https://evil.example' } })).status, 403)
    const st = await fetch(base + '/status', { headers: H })
    assert.equal(st.status, 200)
    assert.equal(st.headers.get('access-control-allow-origin'), 'https://jarvis.shamisaziz.com')
    const pre = await fetch(base + '/action', { method: 'OPTIONS', headers: { Origin: H.Origin } })
    assert.equal(pre.headers.get('access-control-allow-private-network'), 'true')

    const post = (body) => fetch(base + '/action', { method: 'POST', headers: H, body: JSON.stringify(body) }).then(async (r) => [r.status, await r.json()])
    assert.deepEqual((await post({ type: 'system_info' }))[1], { status: 'done', output: 'ran system_info' })
    assert.equal((await post({ type: 'open_app', params: { name: 'Music' } }))[0], 403) // not approved
    assert.equal((await post({ type: 'open_app', params: { name: 'Music' }, approved: true }))[1].status, 'done')
    const [, power] = await post({ type: 'power', params: { action: 'shutdown' }, approved: true })
    assert.equal(power.status, 'denied') // native dialog said no
    assert.equal(confirmed, 1)
    assert.equal((await post({ type: 'format_disk', approved: true }))[0], 400)
  })
})

test('http: DNS rebinding (wrong Host) is refused', async () => {
  await withAgent({ systemInfo: async () => ({}) }, async (base) => {
    const port = new URL(base).port
    const res = await new Promise((resolve) => {
      import('node:http').then(({ request }) => {
        const r = request({ host: '127.0.0.1', port, path: '/health', headers: { Host: `attacker.example:${port}` } }, resolve)
        r.end()
      })
    })
    assert.equal(res.statusCode, 421)
  })
})

test('mac: phone numbers and recipients', async () => {
  const { normalizePhone, resolveRecipient } = await import('../src/mac.mjs')
  assert.equal(normalizePhone('0772 800 257'), '255772800257')
  assert.equal(normalizePhone('+255 772-800-257'), '255772800257')
  assert.equal(normalizePhone('00491701234567'), '491701234567')
  assert.throws(() => normalizePhone('12'))
  assert.deepEqual(await resolveRecipient({ to: 'Harry', phone: '0772800257' }, {}), { name: 'Harry', phone: '255772800257' })
  assert.deepEqual(await resolveRecipient({ to: '+255 772 800 257' }, {}), { name: '+255 772 800 257', phone: '255772800257' })
})

test('policy: AppleScript text is scanned for dangerous commands', async () => {
  const { scanCommandText } = await import('../src/policy.mjs')
  assert.throws(() => scanCommandText('do shell script "sudo rm -rf /"'))
  assert.throws(() => scanCommandText('do shell script "cat ~/.ssh/id_rsa"'))
  scanCommandText('tell application "Safari" to activate')
})

test('http: self-confirming actions skip the generic dialog and pass their own result', async () => {
  let generic = 0
  const deps = {
    confirm: async () => { generic++; return true },
    execute: async (type, params, cfg, confirm) => {
      const ok = await confirm('x', 'To: Harry')
      return ok ? { status: 'done', output: 'Sent to Harry.' } : { status: 'denied', output: 'no' }
    },
    systemInfo: async () => ({}),
  }
  await withAgent(deps, async (base) => {
    const r = await fetch(base + '/action', { method: 'POST', headers: H, body: JSON.stringify({ type: 'whatsapp_send', params: { to: 'Harry', message: 'hi' }, approved: true }) })
    assert.deepEqual(await r.json(), { status: 'done', output: 'Sent to Harry.' })
    assert.equal(generic, 1) // only the action's own, specific dialog
    const r2 = await fetch(base + '/action', { method: 'POST', headers: H, body: JSON.stringify({ type: 'whatsapp_send', params: {}, approved: false }) })
    assert.equal(r2.status, 403)
  })
})
