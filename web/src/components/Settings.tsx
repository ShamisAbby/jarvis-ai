import { useShallow } from 'zustand/react/shallow'
import { useEffect, useState, type ReactNode } from 'react'
import { agent, agentToken } from '../lib/agent'
import { del, get, post, str, type SecretState } from '../lib/api'
import { browserVoices } from '../lib/speech'
import { useStore } from '../lib/store'

const TABS = ['General', 'AI', 'Voice', 'Location', 'Computer', 'Integrations', 'Security', 'Activity'] as const
type Tab = (typeof TABS)[number]

export function SettingsPage() {
  const initial = useStore((s) => s.settingsTab)
  const [tab, setTab] = useState<Tab>((TABS as readonly string[]).includes(initial) ? (initial as Tab) : 'General')
  return (
    <>
      <div className="tabs">
        {TABS.map((t) => <button key={t} className={`tb ${tab === t ? 'active' : ''}`} onClick={() => setTab(t)}>{t}</button>)}
      </div>
      <div className="body">
        {tab === 'General' && <General />}
        {tab === 'AI' && <AiSettings />}
        {tab === 'Voice' && <VoiceSettings />}
        {tab === 'Location' && <Location />}
        {tab === 'Computer' && <Computer />}
        {tab === 'Integrations' && <Integrations />}
        {tab === 'Security' && <Security />}
        {tab === 'Activity' && <Activity />}
      </div>
    </>
  )
}

/** Local form state over a subset of settings, saved together. */
function useForm(keys: string[]) {
  const { settings, saveSettings, toast } = useStore(useShallow((s) => ({ settings: s.settings, saveSettings: s.saveSettings, toast: s.toast })))
  const [v, setV] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    setV(Object.fromEntries(keys.map((k) => [k, str(settings, k)])))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings])
  const set = (k: string, val: string) => setV((o) => ({ ...o, [k]: val }))
  const save = async (extra: Record<string, string> = {}) => {
    setSaving(true)
    try {
      const changed = Object.fromEntries(Object.entries({ ...v, ...extra }).filter(([k, val]) => val !== str(settings, k)))
      if (Object.keys(changed).length) await saveSettings(changed)
      toast('Settings saved')
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error')
    } finally {
      setSaving(false)
    }
  }
  return { v, set, save, saving }
}

const Field = ({ label, help, children }: { label: string; help?: ReactNode; children: ReactNode }) => (
  <div className="field"><label>{label}</label>{children}{help && <div className="help">{help}</div>}</div>
)

function General() {
  const f = useForm(['assistant_name', 'user_title', 'personality', 'custom_instructions', 'accent_hue'])
  return (
    <form className="form" onSubmit={(e) => { e.preventDefault(); void f.save() }}>
      <Field label="Assistant name"><input className="input" maxLength={40} value={f.v.assistant_name ?? ''} onChange={(e) => f.set('assistant_name', e.target.value)} /></Field>
      <Field label="How it addresses you"><input className="input" maxLength={40} value={f.v.user_title ?? ''} onChange={(e) => f.set('user_title', e.target.value)} /></Field>
      <Field label="Personality"><textarea className="textarea" maxLength={2000} value={f.v.personality ?? ''} onChange={(e) => f.set('personality', e.target.value)} /></Field>
      <Field label="Custom instructions" help="Anything Jarvis should always keep in mind: your work, how you like answers, languages you speak…">
        <textarea className="textarea" maxLength={4000} value={f.v.custom_instructions ?? ''} onChange={(e) => f.set('custom_instructions', e.target.value)} />
      </Field>
      <Field label={`Accent colour (hue ${f.v.accent_hue})`}>
        <input type="range" min={0} max={359} value={f.v.accent_hue ?? '190'} onChange={(e) => { f.set('accent_hue', e.target.value); document.documentElement.style.setProperty('--hue', e.target.value) }} />
      </Field>
      <button className="btn primary" disabled={f.saving}>Save</button>
    </form>
  )
}

function SecretInput({ name, state, value, onChange, placeholder }: { name: string; state?: SecretState | string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  const s = typeof state === 'object' ? state : undefined
  return (
    <div className="row-gap">
      <input className="input" style={{ flex: 1 }} type="password" autoComplete="off" name={name} value={value} onChange={(e) => onChange(e.target.value)} placeholder={s?.set ? (s.source === 'server' ? 'Set on the server' : '•••••••• saved') : placeholder ?? 'Not set'} />
      {s?.source === 'user' && <span className="tag on">SAVED</span>}
      {s?.source === 'server' && <span className="tag">SERVER</span>}
    </div>
  )
}

const PROVIDERS = [
  ['anthropic', 'Anthropic Claude', 'console.anthropic.com → API keys'],
  ['openai', 'OpenAI', 'platform.openai.com → API keys'],
  ['gemini', 'Google Gemini', 'aistudio.google.com → Get API key'],
  ['openrouter', 'OpenRouter (many models)', 'openrouter.ai → Keys'],
  ['local', 'Local model on this computer', 'Ollama / OpenJarvis / Claude Code via the Local Agent'],
] as const

function AiSettings() {
  const { settings, saveSettings, toast } = useStore(useShallow((s) => ({ settings: s.settings, saveSettings: s.saveSettings, toast: s.toast })))
  const f = useForm(['provider', 'model', 'temperature'])
  const [keys, setKeys] = useState<Record<string, string>>({})
  const [models, setModels] = useState<string[]>([])
  const [loadingModels, setLoadingModels] = useState(false)
  const provider = f.v.provider || 'anthropic'
  const loadModels = async () => {
    setLoadingModels(true)
    try {
      if (provider === 'local') {
        const r = await agent.models(str(settings, 'agent_url', 'http://127.0.0.1:8787'))
        setModels(r.models)
      } else {
        const r = await get<{ models: string[] }>(`/ai/models?provider=${provider}`)
        setModels(r.models)
      }
    } catch (e) {
      setModels([])
      toast(e instanceof Error ? e.message : String(e), 'error')
    } finally {
      setLoadingModels(false)
    }
  }
  return (
    <form className="form" onSubmit={async (e) => {
      e.preventDefault()
      const secret = Object.fromEntries(Object.entries(keys).filter(([, v]) => v.trim()))
      if (Object.keys(secret).length) {
        try { await saveSettings(secret); setKeys({}) } catch (err) { toast(err instanceof Error ? err.message : String(err), 'error'); return }
      }
      await f.save()
    }}>
      <Field label="Provider">
        <select className="select" value={provider} onChange={(e) => { f.set('provider', e.target.value); f.set('model', ''); setModels([]) }}>
          {PROVIDERS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
      </Field>
      <Field label="Model" help="Leave empty for the provider's default. Load the list to pick from the models your key can use.">
        <div className="row-gap">
          {models.length ? (
            <select className="select" style={{ flex: 1 }} value={f.v.model ?? ''} onChange={(e) => f.set('model', e.target.value)}>
              <option value="">Default</option>
              {models.map((m) => <option key={m}>{m}</option>)}
            </select>
          ) : (
            <input className="input" style={{ flex: 1 }} value={f.v.model ?? ''} onChange={(e) => f.set('model', e.target.value)} placeholder="Default" />
          )}
          <button type="button" className="btn" onClick={() => void loadModels()} disabled={loadingModels}>{loadingModels ? '…' : 'Load list'}</button>
        </div>
      </Field>
      <Field label={`Creativity (temperature ${f.v.temperature || '0.7'})`}>
        <input type="range" min={0} max={1.5} step={0.1} value={f.v.temperature || '0.7'} onChange={(e) => f.set('temperature', e.target.value)} />
      </Field>
      <div className="section-title">API KEYS</div>
      <p className="small muted">Keys are encrypted on the server and never sent back to the browser. Only the provider you select is used.</p>
      {PROVIDERS.filter(([k]) => k !== 'local').map(([k, label, where]) => (
        <Field key={k} label={label} help={where}>
          <SecretInput name={`${k}_api_key`} state={settings?.[`${k}_api_key`]} value={keys[`${k}_api_key`] ?? ''} onChange={(v) => setKeys({ ...keys, [`${k}_api_key`]: v })} />
        </Field>
      ))}
      <div className="row-gap">
        <button className="btn primary" disabled={f.saving}>Save</button>
        {PROVIDERS.filter(([k]) => k !== 'local').some(([k]) => (settings?.[`${k}_api_key`] as SecretState | undefined)?.source === 'user') && (
          <button type="button" className="btn danger" onClick={() => { const which = prompt('Remove which key? (anthropic, openai, gemini, openrouter)'); if (which) void saveSettings({ [`${which.trim()}_api_key`]: '' }).then(() => toast('Key removed'), (e) => toast(e.message, 'error')) }}>Remove a key…</button>
        )}
      </div>
    </form>
  )
}

function VoiceSettings() {
  const { settings, saveSettings, say, toast } = useStore(useShallow((s) => ({ settings: s.settings, saveSettings: s.saveSettings, say: s.say, toast: s.toast })))
  const f = useForm(['voice_engine', 'voice_name', 'voice_rate', 'voice_pitch', 'speech_lang', 'elevenlabs_voice_id', 'auto_speak', 'listen_mode', 'clap_wake', 'acknowledge'])
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(browserVoices())
  const [elKey, setElKey] = useState('')
  useEffect(() => {
    const upd = () => setVoices(browserVoices())
    window.speechSynthesis?.addEventListener('voiceschanged', upd)
    return () => window.speechSynthesis?.removeEventListener('voiceschanged', upd)
  }, [])
  return (
    <form className="form" onSubmit={async (e) => {
      e.preventDefault()
      if (elKey.trim()) {
        try { await saveSettings({ elevenlabs_api_key: elKey.trim() }); setElKey('') } catch (err) { toast(String((err as Error).message), 'error'); return }
      }
      await f.save()
    }}>
      <Field label="Voice engine">
        <select className="select" value={f.v.voice_engine} onChange={(e) => f.set('voice_engine', e.target.value)}>
          <option value="browser">Browser voice (free, works offline)</option>
          <option value="elevenlabs">ElevenLabs (natural, needs key)</option>
          <option value="openai">OpenAI voice (needs OpenAI key)</option>
        </select>
      </Field>
      {f.v.voice_engine === 'browser' && (
        <Field label="Browser voice">
          <select className="select" value={f.v.voice_name} onChange={(e) => f.set('voice_name', e.target.value)}>
            <option value="">Automatic (British male if available)</option>
            {voices.map((v) => <option key={v.name} value={v.name}>{v.name} — {v.lang}</option>)}
          </select>
        </Field>
      )}
      {f.v.voice_engine === 'openai' && (
        <Field label="OpenAI voice"><select className="select" value={f.v.voice_name || 'onyx'} onChange={(e) => f.set('voice_name', e.target.value)}>{['onyx', 'echo', 'fable', 'alloy', 'ash', 'sage', 'nova', 'shimmer'].map((v) => <option key={v}>{v}</option>)}</select></Field>
      )}
      {f.v.voice_engine === 'elevenlabs' && (
        <>
          <Field label="ElevenLabs API key"><SecretInput name="elevenlabs_api_key" state={settings?.elevenlabs_api_key} value={elKey} onChange={setElKey} /></Field>
          <Field label="ElevenLabs voice ID" help="Default is “George”, a British male voice."><input className="input" value={f.v.elevenlabs_voice_id} onChange={(e) => f.set('elevenlabs_voice_id', e.target.value)} /></Field>
        </>
      )}
      <div className="row-gap">
        <Field label={`Speed ${f.v.voice_rate}`}><input type="range" min={0.6} max={1.6} step={0.05} value={f.v.voice_rate || '1'} onChange={(e) => f.set('voice_rate', e.target.value)} /></Field>
        <Field label={`Pitch ${f.v.voice_pitch}`}><input type="range" min={0.5} max={1.5} step={0.05} value={f.v.voice_pitch || '1'} onChange={(e) => f.set('voice_pitch', e.target.value)} /></Field>
      </div>
      <Field label="Speech language" help="Used for recognising your voice, e.g. en-GB, en-US, en-KE, sw-TZ, de-DE.">
        <input className="input" value={f.v.speech_lang} onChange={(e) => f.set('speech_lang', e.target.value)} maxLength={16} />
      </Field>
      <label className="check"><input type="checkbox" checked={f.v.auto_speak === '1'} onChange={(e) => f.set('auto_speak', e.target.checked ? '1' : '0')} /> Speak every answer (otherwise only when you talk to Jarvis)</label>
      <Field label="When should Jarvis listen?" help="Hands-free modes keep the microphone on while Jarvis is open (Chrome or Edge recommended). Jarvis stops listening while it speaks so it doesn't hear itself.">
        <select className="select" value={f.v.listen_mode || 'push'} onChange={(e) => f.set('listen_mode', e.target.value)}>
          <option value="push">Only when I click the mic or press Space</option>
          <option value="wake">Hands-free: when I say “{str(settings, 'assistant_name', 'Jarvis')}” or clap twice, then keep the conversation going</option>
          <option value="open">Always listening: everything I say is a command (quiet rooms)</option>
        </select>
      </Field>
      <label className="check"><input type="checkbox" checked={f.v.acknowledge !== '0'} onChange={(e) => f.set('acknowledge', e.target.checked ? '1' : '0')} /> Answer when called (“Yes {str(settings, 'user_title', 'Sir')}?”, “Checking the weather {str(settings, 'user_title', 'Sir')}.”)</label>
      <label className="check"><input type="checkbox" checked={f.v.clap_wake !== '0'} disabled={f.v.listen_mode === 'push' || !f.v.listen_mode} onChange={(e) => f.set('clap_wake', e.target.checked ? '1' : '0')} /> Double clap 👏👏 wakes Jarvis (and interrupts it while speaking)</label>
      <div className="row-gap">
        <button className="btn primary" disabled={f.saving}>Save</button>
        <button type="button" className="btn" onClick={() => void say(`Good day ${str(settings, 'user_title', 'Sir')}. All systems are online.`)}>Test voice</button>
      </div>
    </form>
  )
}

function Location() {
  const { toast } = useStore(useShallow((s) => ({ toast: s.toast })))
  const f = useForm(['location_name', 'location_lat', 'location_lon', 'timezone', 'world_clocks'])
  const [q, setQ] = useState('')
  const zones = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? []
  const lookup = async () => {
    try {
      const r = await get<{ name: string; lat: number; lon: number; timezone: string }>(`/geocode?q=${encodeURIComponent(q)}`)
      f.set('location_name', r.name)
      f.set('location_lat', String(r.lat))
      f.set('location_lon', String(r.lon))
      f.set('timezone', r.timezone)
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error')
    }
  }
  return (
    <form className="form" onSubmit={(e) => { e.preventDefault(); void f.save() }}>
      <Field label="Find a place">
        <div className="row-gap"><input className="input" style={{ flex: 1 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="City name" /><button type="button" className="btn" onClick={() => void lookup()} disabled={!q}>Look up</button></div>
      </Field>
      <Field label="Home location (weather)"><input className="input" value={f.v.location_name} onChange={(e) => f.set('location_name', e.target.value)} /></Field>
      <div className="row-gap">
        <Field label="Latitude"><input className="input" value={f.v.location_lat} onChange={(e) => f.set('location_lat', e.target.value)} /></Field>
        <Field label="Longitude"><input className="input" value={f.v.location_lon} onChange={(e) => f.set('location_lon', e.target.value)} /></Field>
      </div>
      <Field label="Your time zone">
        <select className="select" value={f.v.timezone} onChange={(e) => f.set('timezone', e.target.value)}>{zones.map((z) => <option key={z}>{z}</option>)}</select>
      </Field>
      <Field label="World clocks" help="Comma-separated IANA time zones, e.g. Europe/London, Asia/Tokyo">
        <input className="input" value={f.v.world_clocks} onChange={(e) => f.set('world_clocks', e.target.value)} />
      </Field>
      <button className="btn primary" disabled={f.saving}>Save</button>
    </form>
  )
}

function Computer() {
  const { settings, toast, pollAgent, agentState } = useStore(useShallow((s) => ({ settings: s.settings, toast: s.toast, pollAgent: s.pollAgent, agentState: s.agentState })))
  const f = useForm(['agent_url'])
  const [token, setToken] = useState(agentToken.get())
  const [caps, setCaps] = useState<Awaited<ReturnType<typeof agent.capabilities>> | null>(null)
  const [testing, setTesting] = useState(false)
  const base = f.v.agent_url || str(settings, 'agent_url', 'http://127.0.0.1:8787')
  const test = async () => {
    setTesting(true)
    agentToken.set(token)
    try {
      await agent.health(base)
      setCaps(await agent.capabilities(base))
      await pollAgent()
      toast('Local Agent connected')
    } catch (e) {
      setCaps(null)
      toast(`Could not reach the agent: ${e instanceof Error ? e.message : e}`, 'error')
    } finally {
      setTesting(false)
    }
  }
  useEffect(() => {
    if (agentToken.get()) agent.capabilities(base).then(setCaps).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (
    <div className="form">
      <p className="small">The <b>Jarvis Local Agent</b> is a small program on your computer. It lets Jarvis read live system stats and — only after you approve — open apps, files and links, control music, run your approved scripts and power actions. High-risk actions also ask you in a native dialog on the computer.</p>
      <ol className="small muted" style={{ paddingLeft: 18, lineHeight: 1.5 }}>
        <li>On your Mac, double-click <code>Start Jarvis Agent.command</code> in the jarvis-ai folder (needs Node.js 20+).</li>
        <li>Copy the <b>pairing token</b> it prints and paste it below. The token stays in this browser only.</li>
        <li>In Chrome, allow “access to devices on your local network” if asked.</li>
      </ol>
      <Field label="Status"><span className={`tag ${agentState === 'online' ? 'on' : 'off'}`}>{agentState.toUpperCase()}</span></Field>
      <Field label="Agent address"><input className="input" value={f.v.agent_url} onChange={(e) => f.set('agent_url', e.target.value)} /></Field>
      <label className="check">
        <input type="checkbox" checked={str(settings, 'auto_approve_medium') === '1'} onChange={(e) => void useStore.getState().saveSettings({ auto_approve_medium: e.target.checked ? '1' : '0' }).catch((err) => toast(err.message, 'error'))} />
        Don’t ask before everyday actions (open/close apps, files and links, music, contact lookup). Messages, typing, shortcuts, scripts, commands and power always ask.
      </label>
      <Field label="Pairing token"><input className="input" type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" /></Field>
      <div className="row-gap">
        <button className="btn primary" onClick={() => void f.save().then(test)} disabled={testing}>{testing ? 'Connecting…' : 'Save & connect'}</button>
        {agentToken.get() && <button className="btn danger" onClick={() => { agentToken.set(''); setToken(''); setCaps(null); void pollAgent() }}>Unpair</button>}
      </div>
      {caps && (
        <div className="item small">
          <div>Agent v{caps.version} · commands {caps.allowCommands ? 'allowed (each asks you)' : 'disabled'}</div>
          <div className="muted">Folders: {caps.fileRoots.join(', ')}</div>
          <div className="muted">Approved scripts: {caps.scripts.join(', ') || 'none'}</div>
          <div className="muted">Local model: {caps.llm.engine} {caps.llm.model}</div>
        </div>
      )}
    </div>
  )
}

function Integrations() {
  const { settings, saveSettings, toast } = useStore(useShallow((s) => ({ settings: s.settings, saveSettings: s.saveSettings, toast: s.toast })))
  const f = useForm(['imap_host', 'imap_user'])
  const [secret, setSecret] = useState<Record<string, string>>({})
  const set = (k: string) => (v: string) => setSecret({ ...secret, [k]: v })
  return (
    <form className="form" onSubmit={async (e) => {
      e.preventDefault()
      const s = Object.fromEntries(Object.entries(secret).filter(([, v]) => v.trim()))
      try {
        if (Object.keys(s).length) await saveSettings(s)
        setSecret({})
        await f.save()
      } catch (err) {
        toast(err instanceof Error ? err.message : String(err), 'error')
      }
    }}>
      <div className="section-title">CALENDAR</div>
      <Field label="Private iCal URLs" help="Google Calendar: Settings → your calendar → Integrate → “Secret address in iCal format”. iCloud: share calendar publicly. One URL per line. Stored encrypted; read-only.">
        <SecretInput name="calendar_ics_urls" state={settings?.calendar_ics_urls} value={secret.calendar_ics_urls ?? ''} onChange={set('calendar_ics_urls')} placeholder="https://calendar.google.com/calendar/ical/…/basic.ics" />
      </Field>
      <div className="section-title">EMAIL (READ-ONLY)</div>
      <Field label="IMAP server" help="Gmail: imap.gmail.com with an App Password (myaccount.google.com → Security → App passwords). Hostinger: imap.hostinger.com."><input className="input" value={f.v.imap_host} onChange={(e) => f.set('imap_host', e.target.value)} placeholder="imap.gmail.com" /></Field>
      <Field label="Email address"><input className="input" value={f.v.imap_user} onChange={(e) => f.set('imap_user', e.target.value)} autoComplete="off" /></Field>
      <Field label="Password / app password"><SecretInput name="imap_password" state={settings?.imap_password} value={secret.imap_password ?? ''} onChange={set('imap_password')} /></Field>
      <div className="section-title">WEB SEARCH</div>
      <p className="small muted">Works without a key (DuckDuckGo / Wikipedia). A key gives better, fresher results.</p>
      <Field label="Tavily API key" help="tavily.com — free tier available"><SecretInput name="tavily_api_key" state={settings?.tavily_api_key} value={secret.tavily_api_key ?? ''} onChange={set('tavily_api_key')} /></Field>
      <Field label="Brave Search API key" help="brave.com/search/api"><SecretInput name="brave_api_key" state={settings?.brave_api_key} value={secret.brave_api_key ?? ''} onChange={set('brave_api_key')} /></Field>
      <button className="btn primary" disabled={f.saving}>Save</button>
    </form>
  )
}

interface SessionRow { id: number; ip: string; user_agent: string; last_seen_at: string; current: boolean }

function Security() {
  const { toast } = useStore(useShallow((s) => ({ toast: s.toast })))
  const [cur, setCur] = useState('')
  const [next, setNext] = useState('')
  const [sessions, setSessions] = useState<SessionRow[]>([])
  const load = () => get<SessionRow[]>('/auth/sessions').then(setSessions).catch(() => {})
  useEffect(() => { void load() }, [])
  return (
    <div className="form">
      <form className="form" onSubmit={async (e) => {
        e.preventDefault()
        try {
          await post('/auth/password', { current_password: cur, new_password: next })
          setCur(''); setNext('')
          toast('Password changed. Other sessions were signed out.')
          void load()
        } catch (err) {
          toast(err instanceof Error ? err.message : String(err), 'error')
        }
      }}>
        <div className="section-title">CHANGE PASSWORD</div>
        <Field label="Current password"><input className="input" type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" required /></Field>
        <Field label="New password" help="At least 10 characters with letters and numbers."><input className="input" type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required minLength={10} /></Field>
        <button className="btn primary">Change password</button>
      </form>
      <div className="section-title">SIGNED-IN DEVICES</div>
      {sessions.map((s) => (
        <div key={s.id} className="item small">
          <div className="row"><span>{s.user_agent.slice(0, 70) || 'Unknown device'}</span>{s.current ? <span className="tag on">THIS DEVICE</span> : <button className="btn sm danger" onClick={() => void del(`/auth/sessions/${s.id}`).then(load)}>Sign out</button>}</div>
          <div className="muted">{s.ip} · last active {new Date(s.last_seen_at).toLocaleString()}</div>
        </div>
      ))}
    </div>
  )
}

interface AuditRow { id: number; action: string; detail: Record<string, unknown>; ip: string; created_at: string }

function Activity() {
  const [rows, setRows] = useState<AuditRow[]>([])
  useEffect(() => { get<AuditRow[]>('/audit').then(setRows).catch(() => {}) }, [])
  return (
    <div className="list">
      <p className="small muted">Security-relevant activity: sign-ins, settings changes, actions Jarvis proposed and what you decided.</p>
      {rows.map((r) => (
        <div key={r.id} className="item small">
          <div className="row"><b>{r.action}</b><span className="muted">{new Date(r.created_at).toLocaleString()}</span></div>
          <div className="muted" style={{ fontFamily: 'ui-monospace, monospace', fontSize: 11, wordBreak: 'break-all' }}>{JSON.stringify(r.detail)}</div>
        </div>
      ))}
    </div>
  )
}
