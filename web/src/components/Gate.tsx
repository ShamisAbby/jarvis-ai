import { useState } from 'react'
import { post, type AuthStatus, type User } from '../lib/api'
import { useStore } from '../lib/store'
import { Panel } from './Panels'

/** Sign-in, or first-run owner setup (needs the setup token from the server config). */
export function Gate({ status }: { status: AuthStatus }) {
  const setAuth = useStore((s) => s.setAuth)
  const setup = status.needs_setup
  const [f, setF] = useState({ username: '', password: '', display_name: '', setup_token: '', confirm: '' })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value })

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErr('')
    if (setup && f.password !== f.confirm) return setErr('Passwords do not match.')
    setBusy(true)
    try {
      const r = await post<{ user: User; csrf: string }>(setup ? '/auth/setup' : '/auth/login', setup ? f : { username: f.username, password: f.password })
      setAuth({ configured: true, needs_setup: false, signed_in: true, user: r.user, csrf: r.csrf })
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="gate">
      <Panel className="card">
        <h1>J.A.R.V.I.S.</h1>
        <div className="sub">{setup ? 'FIRST-TIME SETUP' : 'AUTHORISATION REQUIRED'}</div>
        <form className="form" onSubmit={submit}>
          {setup && (
            <>
              <div className="field"><label>Setup token</label><input className="input" value={f.setup_token} onChange={set('setup_token')} required autoComplete="off" /><div className="help">A one-time token generated on the server. Find SETUP_TOKEN in <code>storage/secrets.php</code> (hPanel → File Manager → public_html/jarvis-ai/storage) — see the README.</div></div>
              <div className="field"><label>Your name</label><input className="input" value={f.display_name} onChange={set('display_name')} required maxLength={100} placeholder="Shamis Aziz" /></div>
            </>
          )}
          <div className="field"><label>Username</label><input className="input" value={f.username} onChange={set('username')} required autoComplete="username" autoCapitalize="none" /></div>
          <div className="field"><label>Password</label><input className="input" type="password" value={f.password} onChange={set('password')} required autoComplete={setup ? 'new-password' : 'current-password'} minLength={setup ? 10 : 1} /></div>
          {setup && <div className="field"><label>Confirm password</label><input className="input" type="password" value={f.confirm} onChange={set('confirm')} required autoComplete="new-password" /></div>}
          {err && <div className="err" role="alert">{err}</div>}
          <button className="btn primary" disabled={busy}>{busy ? 'Verifying…' : setup ? 'Create account' : 'Sign in'}</button>
        </form>
      </Panel>
    </div>
  )
}
