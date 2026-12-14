import { useShallow } from 'zustand/react/shallow'
import { useEffect, useState } from 'react'
import { agent } from './lib/agent'
import { ApiError, get, post, setUnauthorizedHandler, str, type AuthStatus, type Reminder } from './lib/api'
import { useStore } from './lib/store'
import { applyVoiceSettings, initVoice } from './lib/voiceControl'
import { Center } from './components/Center'
import { Drawer } from './components/Drawer'
import { Gate } from './components/Gate'
import { ClockWeather, GlobalMap, NetworkTraffic, QuickCommands, SystemInfo, SystemStatus, VoiceControl, WorldClock } from './components/Panels'
import { CloseIcon } from './components/Icons'

export function App() {
  const { auth, setAuth, settings, loadSettings } = useStore(useShallow((s) => ({ auth: s.auth, setAuth: s.setAuth, settings: s.settings, loadSettings: s.loadSettings })))
  const [bootError, setBootError] = useState('')

  useEffect(() => {
    const check = () =>
      get<AuthStatus>('/auth/status')
        .then((s) => { setAuth(s); setBootError('') })
        .catch((e: ApiError) => setBootError(e.status === 503 ? 'Jarvis is not configured on this server yet. See the README (Deployment → first-time server setup).' : e.message))
    check()
    setUnauthorizedHandler(() => void check())
  }, [setAuth])

  useEffect(() => {
    if (auth?.signed_in) loadSettings().catch(() => {})
  }, [auth?.signed_in, loadSettings])

  if (bootError) {
    return (
      <>
        <div className="hud-bg" />
        <div className="gate"><div className="panel card"><div className="inner"><h1>J.A.R.V.I.S.</h1><p className="err" style={{ textAlign: 'center' }}>{bootError}</p></div></div></div>
      </>
    )
  }
  if (!auth) return <div className="hud-bg" />
  if (!auth.signed_in) {
    return (
      <>
        <div className="hud-bg" />
        <Gate status={auth} />
      </>
    )
  }
  return (
    <>
      <div className="hud-bg" />
      {settings ? <Hud /> : null}
      <Drawer />
      <Toasts />
    </>
  )
}

function Hud() {
  const { pollAgent, agentState, settings, toast, say } = useStore(useShallow((s) => ({ pollAgent: s.pollAgent, agentState: s.agentState, settings: s.settings, toast: s.toast, say: s.say })))

  // Local Agent polling: fast when online, slow when not.
  useEffect(() => {
    let alive = true
    let timer = 0
    const loop = async () => {
      await pollAgent()
      if (!alive) return
      const st = useStore.getState()
      if (st.agentState === 'online' && !st.agentVersion) {
        agent.health(str(st.settings, 'agent_url', 'http://127.0.0.1:8787')).then((h) => useStore.setState({ agentVersion: h.version })).catch(() => {})
      }
      timer = window.setTimeout(loop, document.hidden ? 15000 : st.agentState === 'online' ? 2000 : 20000)
    }
    void loop()
    return () => { alive = false; clearTimeout(timer) }
  }, [pollAgent, agentState === 'unpaired'])

  // Reminders: poll the server, notify and speak.
  useEffect(() => {
    if ('Notification' in window && Notification.permission === 'default') {
      const ask = () => { void Notification.requestPermission(); window.removeEventListener('click', ask) }
      window.addEventListener('click', ask, { once: true })
    }
    const check = async () => {
      try {
        const due = await get<Reminder[]>('/reminders/due')
        for (const r of due) {
          toast(`⏰ ${r.text}`, 'reminder')
          if ('Notification' in window && Notification.permission === 'granted') new Notification('Jarvis reminder', { body: r.text, tag: `rem-${r.id}` })
          void say(`Excuse me ${str(useStore.getState().settings, 'user_title', 'Sir')}. A reminder: ${r.text}`)
        }
      } catch { /* offline; try again */ }
    }
    void check()
    const t = setInterval(check, 30000)
    return () => clearInterval(t)
  }, [toast, say])

  // Hands-free listening, wake word and double clap follow the settings.
  useEffect(() => { initVoice() }, [])
  useEffect(() => { applyVoiceSettings() }, [str(settings, 'listen_mode'), str(settings, 'clap_wake'), str(settings, 'speech_lang'), str(settings, 'assistant_name')])

  return (
    <main className="hud">
      <div className="col side left">
        <SystemStatus />
        <VoiceControl />
        <QuickCommands />
        <NetworkTraffic />
      </div>
      <Center />
      <div className="col side right">
        <ClockWeather />
        <SystemInfo />
        <WorldClock />
        <GlobalMap />
        <SignOut />
      </div>
    </main>
  )
}

function SignOut() {
  const user = useStore((s) => s.user)
  return (
    <div className="row-gap small muted" style={{ justifyContent: 'flex-end', padding: '0 4px' }}>
      <span>Signed in as {user?.username}</span>
      <button className="btn sm" onClick={() => void post('/auth/logout').finally(() => location.reload())}>Sign out</button>
    </div>
  )
}

function Toasts() {
  const { toasts, dismissToast } = useStore(useShallow((s) => ({ toasts: s.toasts, dismissToast: s.dismissToast })))
  return (
    <div className="toasts" role="status">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          <span>{t.text}</span>
          <button onClick={() => dismissToast(t.id)} aria-label="Dismiss"><CloseIcon /></button>
        </div>
      ))}
    </div>
  )
}
