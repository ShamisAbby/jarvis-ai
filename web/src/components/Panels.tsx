import { useShallow } from 'zustand/react/shallow'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { get, str, type SysStatus, type Weather } from '../lib/api'
import { useStore } from '../lib/store'
import { toggleListening } from '../lib/voiceControl'
import { LAND_ROWS, LAT_MAX, LAT_MIN, MAP_H, MAP_W } from '../lib/worldmap'
import { MicIcon, WeatherIcon } from './Icons'
import { Wave } from './Wave'

export function Panel({ title, extra, children, className = '' }: { title?: string; extra?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`panel ${className}`}>
      <div className="inner">
        {title && (
          <h2>
            <span>{title}</span>
            {extra}
          </h2>
        )}
        {children}
      </div>
    </section>
  )
}

const pct = (v: number | null | undefined) => (v == null ? '—' : `${Math.round(v)}%`)
const rate = (bps?: number) => {
  if (bps == null) return '—'
  if (bps > 1e6) return `${(bps / 1e6).toFixed(1)} MB/s`
  if (bps > 1e3) return `${(bps / 1e3).toFixed(0)} KB/s`
  return `${Math.round(bps)} B/s`
}

function Meter({ label, value, display }: { label: string; value: number | null | undefined; display?: string }) {
  return (
    <div className="meter">
      <span>{label}</span>
      <div className="bar"><i style={{ width: `${Math.max(0, Math.min(100, value ?? 0))}%` }} /></div>
      <b>{display ?? pct(value)}</b>
    </div>
  )
}

/** Uses the Local Agent when paired; otherwise shows the server's health. */
export function SystemStatus() {
  const { sys, agentState } = useStore(useShallow((s) => ({ sys: s.sys, agentState: s.agentState })))
  const [server, setServer] = useState<SysStatus | null>(null)
  useEffect(() => {
    if (agentState === 'online') return
    const load = () => get<SysStatus>('/server/status').then(setServer).catch(() => {})
    load()
    const t = setInterval(load, 15000)
    return () => clearInterval(t)
  }, [agentState])
  const s = agentState === 'online' ? sys : server
  return (
    <Panel title="System Status" extra={<span className={`tag ${agentState === 'online' ? 'on' : 'off'}`}>{agentState === 'online' ? 'THIS COMPUTER' : 'SERVER'}</span>}>
      <Meter label="CPU USAGE" value={s?.cpu} />
      <Meter label="RAM USAGE" value={s?.memory} />
      <Meter label="DISK USAGE" value={s?.disk} />
      {agentState === 'online' ? (
        <Meter label="NETWORK" value={Math.min(100, ((sys?.net_rx_bps ?? 0) / 5e6) * 100)} display={rate(sys?.net_rx_bps)} />
      ) : (
        <p className="empty small">Pair the Local Agent to monitor this computer.</p>
      )}
    </Panel>
  )
}

export function VoiceControl() {
  const { voice, interim, settings, saveSettings, clapActive, audioUnlocked, toast } = useStore(useShallow((s) => ({ voice: s.voice, interim: s.interim, settings: s.settings, saveSettings: s.saveSettings, clapActive: s.clapActive, audioUnlocked: s.audioUnlocked, toast: s.toast })))
  const mode = str(settings, 'listen_mode', 'push')
  const name = str(settings, 'assistant_name', 'Jarvis')
  const label = { idle: mode === 'push' ? 'Standby' : 'Awaiting command', listening: 'Listening…', thinking: 'Processing…', speaking: 'Speaking…' }[voice]
  const hint = interim
    || (mode === 'push' ? 'Click the mic or press Space'
      : !audioUnlocked ? 'Click anywhere once to switch the microphone on'
      : mode === 'wake' ? `Say “${name}”${clapActive ? ' or clap twice' : ''}`
      : `Just speak${clapActive ? ' · clap twice to interrupt' : ''}`)
  const modes: [string, string][] = [['push', 'PUSH'], ['wake', 'HANDS-FREE'], ['open', 'ALWAYS ON']]
  const setMode = (m: string) => saveSettings({ listen_mode: m }).catch((e) => toast(e.message, 'error'))
  return (
    <Panel title="Voice Control">
      <div className="voice-row">
        <button className={`mic ${voice === 'listening' ? 'on' : ''}`} onClick={() => void toggleListening()} aria-label={voice === 'listening' ? 'Stop listening' : 'Start listening'}>
          <MicIcon size={34} />
        </button>
        <div style={{ minWidth: 0 }}>
          <div className="label">{label}</div>
          <div className="sub" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{hint}</div>
        </div>
      </div>
      <Wave />
      <div className="row-gap" role="group" aria-label="Listening mode" style={{ marginTop: 8 }}>
        {modes.map(([k, l]) => (
          <button key={k} className={`tb ${mode === k ? 'active' : ''}`} onClick={() => void setMode(k)} title={k === 'push' ? 'Listen only when you click or press Space' : k === 'wake' ? `Say “${name}” or clap twice` : 'Every sentence is a command'}>{l}</button>
        ))}
      </div>
    </Panel>
  )
}

export function QuickCommands() {
  const { agentState, send, runQuick, toast, say, settings } = useStore(useShallow((s) => ({ agentState: s.agentState, send: s.send, runQuick: s.runQuick, toast: s.toast, say: s.say, settings: s.settings })))
  const online = agentState === 'online'
  const [confirming, setConfirming] = useState(false)
  const run = async (fn: () => Promise<string>) => {
    try {
      toast(await fn())
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error')
    }
  }
  const items: { label: string; needsAgent?: boolean; act: () => void }[] = [
    { label: 'Open Browser', needsAgent: true, act: () => run(() => runQuick('open_url', { url: 'https://www.google.com' })) },
    { label: 'Play Music', needsAgent: true, act: () => run(() => runQuick('media_control', { action: 'play' })) },
    { label: 'Check Weather', act: () => void send('What is the weather like right now and for the next few days?', { speak: true }) },
    {
      label: 'Show Time',
      act: () => {
        const tz = str(settings, 'timezone', 'UTC')
        const t = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: 'numeric', minute: '2-digit', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date())
        toast(t)
        void say(`It is ${t}.`)
      },
    },
    { label: 'Daily Briefing', act: () => void send('Give me my daily briefing and help me plan today.', { speak: true }) },
    { label: 'Shutdown', needsAgent: true, act: () => setConfirming(true) },
  ]
  return (
    <Panel title="Quick Commands">
      <ul className="qc">
        {items.map((i) => (
          <li key={i.label}>
            <button onClick={i.act} disabled={i.needsAgent && !online} title={i.needsAgent && !online ? 'Needs the Local Agent (Settings → Computer)' : undefined}>
              <span>{i.label}</span>
              <span>›</span>
            </button>
          </li>
        ))}
      </ul>
      {confirming && (
        <div className="action-card high" style={{ marginTop: 8 }}>
          <div className="what">Shut down this computer?</div>
          <div className="small muted">You will also be asked to confirm on the computer itself.</div>
          <div className="row-gap">
            <button className="btn danger" onClick={() => { setConfirming(false); void run(() => runQuick('power', { action: 'shutdown' })) }}>Shut down</button>
            <button className="btn" onClick={() => setConfirming(false)}>Cancel</button>
          </div>
        </div>
      )}
    </Panel>
  )
}

export function NetworkTraffic() {
  const { netHistory, agentState, sys } = useStore(useShallow((s) => ({ netHistory: s.netHistory, agentState: s.agentState, sys: s.sys })))
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current
    if (!c) return
    const dpr = Math.min(devicePixelRatio || 1, 2)
    const w = c.clientWidth
    const h = c.clientHeight
    c.width = w * dpr
    c.height = h * dpr
    const g = c.getContext('2d')!
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    const hue = getComputedStyle(document.documentElement).getPropertyValue('--hue') || '190'
    g.clearRect(0, 0, w, h)
    g.strokeStyle = `hsla(${hue},100%,55%,.12)`
    for (let x = 0; x < w; x += w / 8) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke() }
    for (let y = 0; y < h; y += h / 4) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke() }
    if (netHistory.length < 2) return
    const max = Math.max(50_000, ...netHistory.map((p) => Math.max(p.rx, p.tx)))
    const plot = (key: 'rx' | 'tx', color: string, fill: boolean) => {
      g.beginPath()
      netHistory.forEach((p, i) => {
        const x = (i / 59) * w
        const y = h - (p[key] / max) * (h - 6) - 2
        if (i) g.lineTo(x, y)
        else g.moveTo(x, y)
      })
      g.strokeStyle = color
      g.lineWidth = 1.6
      g.shadowColor = color
      g.shadowBlur = 6
      g.stroke()
      g.shadowBlur = 0
      if (fill) {
        g.lineTo(((netHistory.length - 1) / 59) * w, h)
        g.lineTo(0, h)
        g.closePath()
        const grad = g.createLinearGradient(0, 0, 0, h)
        grad.addColorStop(0, `hsla(${hue},100%,55%,.35)`)
        grad.addColorStop(1, `hsla(${hue},100%,55%,0)`)
        g.fillStyle = grad
        g.fill()
      }
    }
    plot('rx', `hsl(${hue},100%,60%)`, true)
    plot('tx', `hsl(${Number(hue) + 40},100%,70%)`, false)
  }, [netHistory])
  return (
    <Panel title="Network Traffic">
      {agentState !== 'online' ? (
        <p className="empty">Live traffic appears when the Local Agent is running on this computer.</p>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 12, alignItems: 'center' }}>
          <canvas ref={ref} style={{ width: '100%', height: 84 }} aria-label="Network traffic chart" />
          <div className="small" style={{ lineHeight: 1.5 }}>
            <div className="muted">Download ↓</div>
            <div style={{ fontSize: 17, fontWeight: 600 }}>{rate(sys?.net_rx_bps)}</div>
            <div className="muted">Upload ↑</div>
            <div style={{ fontSize: 17, fontWeight: 600 }}>{rate(sys?.net_tx_bps)}</div>
          </div>
        </div>
      )}
    </Panel>
  )
}

function useNow(ms = 1000) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), ms)
    return () => clearInterval(t)
  }, [ms])
  return now
}

export function ClockWeather() {
  const settings = useStore((s) => s.settings)
  const tz = str(settings, 'timezone', 'UTC')
  const now = useNow()
  const [weather, setWeather] = useState<Weather | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    const load = () => get<Weather>('/weather').then((w) => { setWeather(w); setErr('') }).catch((e) => setErr(e.message))
    load()
    const t = setInterval(load, 15 * 60 * 1000)
    return () => clearInterval(t)
  }, [str(settings, 'location_lat'), str(settings, 'location_lon')])
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true }).formatToParts(now)
  const hm = parts.filter((p) => p.type !== 'dayPeriod').map((p) => p.value).join('').trim()
  const ap = parts.find((p) => p.type === 'dayPeriod')?.value
  return (
    <Panel className="clock">
      <div className="time">{hm}<small>{ap}</small></div>
      <div className="date">{new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(now)}</div>
      <div className="weather">
        {weather ? (
          <>
            <WeatherIcon code={weather.code} day={weather.is_day} />
            <div>
              <div className="temp">{weather.temperature}°C</div>
              <div className="cond">{weather.condition}</div>
              <div className="cond">{weather.place}</div>
            </div>
          </>
        ) : (
          <span className="empty">{err || 'Loading weather…'}</span>
        )}
      </div>
    </Panel>
  )
}

const fmtUptime = (s?: number) => {
  if (!s) return '—'
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  return d ? `${d}d ${h}h` : `${h}h ${m}m`
}

export function SystemInfo() {
  const { sys, agentState, user, agentVersion } = useStore(useShallow((s) => ({ sys: s.sys, agentState: s.agentState, user: s.user, agentVersion: s.agentVersion })))
  const [batt, setBatt] = useState<{ level: number; charging: boolean } | null>(null)
  useEffect(() => {
    const nav = navigator as Navigator & { getBattery?: () => Promise<{ level: number; charging: boolean; addEventListener: (e: string, f: () => void) => void }> }
    nav.getBattery?.().then((b) => {
      const upd = () => setBatt({ level: Math.round(b.level * 100), charging: b.charging })
      upd()
      b.addEventListener('levelchange', upd)
      b.addEventListener('chargingchange', upd)
    }).catch(() => {})
  }, [])
  const online = agentState === 'online'
  const browserOs = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.platform || '—'
  const battery = online && sys?.battery ? sys.battery : batt ? { percent: batt.level, charging: batt.charging } : null
  const rows: [string, string][] = [
    ['OS', online ? sys?.os ?? '—' : browserOs],
    ['Uptime', online ? fmtUptime(sys?.uptime_sec) : '—'],
    ['User', user?.display_name ?? '—'],
    ['Power', battery ? `${Math.round(battery.percent)}%` : 'AC / unknown'],
    ['Battery', battery ? (battery.charging ? 'Charging' : 'Discharging') : '—'],
    ['Agent', online ? `Online ${agentVersion ? 'v' + agentVersion : ''}` : agentState === 'offline' ? 'Offline' : 'Not paired'],
  ]
  return (
    <Panel title="System Info">
      <div className="kv">
        {rows.map(([k, v]) => (
          <FragmentRow key={k} k={k} v={v} />
        ))}
      </div>
    </Panel>
  )
}
const FragmentRow = ({ k, v }: { k: string; v: string }) => (
  <>
    <span>{k}</span>
    <span>:</span>
    <span title={v}>{v}</span>
  </>
)

export const cityOf = (tz: string) => tz.split('/').pop()!.replace(/_/g, ' ')

export function WorldClock() {
  const settings = useStore((s) => s.settings)
  const now = useNow(15000)
  const zones = str(settings, 'world_clocks').split(',').map((z) => z.trim()).filter(Boolean)
  return (
    <Panel title="World Clock">
      <div className="kv">
        {zones.map((z) => (
          <FragmentRow key={z} k={cityOf(z)} v={new Intl.DateTimeFormat('en-US', { timeZone: z, hour: '2-digit', minute: '2-digit', hour12: true }).format(now)} />
        ))}
      </div>
    </Panel>
  )
}

// approximate coordinates for common zones, used for map markers
const ZONE_COORDS: Record<string, [number, number]> = {
  'Europe/London': [51.5, -0.1], 'America/New_York': [40.7, -74], 'Asia/Dubai': [25.2, 55.3], 'Asia/Tokyo': [35.7, 139.7],
  'Africa/Dar_es_Salaam': [-6.8, 39.3], 'Europe/Berlin': [52.5, 13.4], 'Europe/Paris': [48.9, 2.35], 'America/Los_Angeles': [34, -118.2],
  'Asia/Kolkata': [28.6, 77.2], 'Asia/Shanghai': [31.2, 121.5], 'Australia/Sydney': [-33.9, 151.2], 'Africa/Nairobi': [-1.3, 36.8],
  'Europe/Rome': [41.9, 12.5], 'America/Chicago': [41.9, -87.6], 'Asia/Singapore': [1.35, 103.8], 'America/Sao_Paulo': [-23.5, -46.6],
  'Europe/Istanbul': [41, 29], 'Asia/Riyadh': [24.7, 46.7], 'Africa/Cairo': [30, 31.2], 'Africa/Johannesburg': [-26.2, 28],
}

export function GlobalMap() {
  const settings = useStore((s) => s.settings)
  const zones = str(settings, 'world_clocks').split(',').map((z) => z.trim())
  const home: [number, number] = [Number(str(settings, 'location_lat', '-6.16')), Number(str(settings, 'location_lon', '39.2'))]
  const proj = ([lat, lon]: [number, number]) => [((lon + 180) / 360) * MAP_W, ((LAT_MAX - lat) / (LAT_MAX - LAT_MIN)) * MAP_H]
  const dots: ReactNode[] = []
  LAND_ROWS.forEach((row, j) => {
    for (let i = 0; i < row.length; i++) if (row[i] === '1') dots.push(<circle key={`${i}-${j}`} cx={i + 0.5} cy={j + 0.5} r={0.32} />)
  })
  const markers = zones.map((z) => ZONE_COORDS[z]).filter(Boolean) as [number, number][]
  const [hx, hy] = proj(home)
  return (
    <Panel title="Global Map">
      <svg viewBox={`0 0 ${MAP_W} ${MAP_H}`} style={{ width: '100%', display: 'block' }} role="img" aria-label="World map with clock cities">
        <g fill="var(--c)" opacity="0.55">{dots}</g>
        {markers.map((m, i) => {
          const [x, y] = proj(m)
          return (
            <g key={i}>
              <line x1={hx} y1={hy} x2={x} y2={y} stroke="var(--c)" strokeWidth="0.15" opacity="0.5" />
              <circle cx={x} cy={y} r="0.9" fill="#fff" />
              <circle cx={x} cy={y} r="1.6" fill="none" stroke="var(--c)" strokeWidth="0.25">
                <animate attributeName="r" values="1;3;1" dur="2.6s" begin={`${i * 0.4}s`} repeatCount="indefinite" />
                <animate attributeName="opacity" values="1;0;1" dur="2.6s" begin={`${i * 0.4}s`} repeatCount="indefinite" />
              </circle>
            </g>
          )
        })}
        <circle cx={hx} cy={hy} r="1.3" fill="var(--c)" stroke="#fff" strokeWidth="0.3" />
      </svg>
    </Panel>
  )
}
