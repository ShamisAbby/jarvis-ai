import { useShallow } from 'zustand/react/shallow'
import DOMPurify from 'dompurify'
import { marked } from 'marked'
import { useEffect, useRef, useState } from 'react'
import { api, str } from '../lib/api'
import { useStore, type PendingAction } from '../lib/store'
import { interrupt, toggleListening } from '../lib/voiceControl'
import { Core } from './Core'
import { MicIcon, PaperclipIcon, SendIcon, StopIcon } from './Icons'

marked.setOptions({ breaks: true, gfm: true })
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank')
    node.setAttribute('rel', 'noopener noreferrer')
  }
})
const md = (t: string) => ({ __html: DOMPurify.sanitize(marked.parse(t, { async: false }) as string, { FORBID_TAGS: ['img', 'style', 'iframe', 'form', 'input'] }) })

const TOOL_LABEL: Record<string, string> = {
  create_task: 'Task added', list_tasks: 'Checked tasks', complete_task: 'Task completed', create_note: 'Note saved', search_notes: 'Searched notes',
  create_reminder: 'Reminder set', list_reminders: 'Checked reminders', remember: 'Memory saved', recall: 'Searched memory', daily_briefing: 'Gathered briefing',
  web_search: 'Searched the web', read_webpage: 'Read a web page', get_weather: 'Checked weather', world_time: 'Checked time', calendar_events: 'Checked calendar',
  check_email: 'Checked email', read_email: 'Read an email', list_documents: 'Listed documents', read_document: 'Read a document',
}

export function Center() {
  const { voice, messages, actions, busy, settings, user, interim } = useStore(useShallow((s) => ({ voice: s.voice, messages: s.messages, actions: s.actions, busy: s.busy, settings: s.settings, user: s.user, interim: s.interim })))
  const name = str(settings, 'assistant_name', 'JARVIS')
  const title = str(settings, 'user_title', 'Sir')
  const stateText = { idle: 'ONLINE', listening: 'LISTENING', thinking: 'THINKING', speaking: 'SPEAKING' }[voice]
  const hint = voice === 'listening' ? (interim || 'Go ahead…') : voice === 'thinking' ? 'One moment…' : `How can I help you ${title}?`
  return (
    <div className="center">
      <header className="title">
        <h1>{name.toUpperCase().split('').join('.')}.</h1>
        <p>JUST A RATHER VERY INTELLIGENT SYSTEM</p>
        <Toolbar />
      </header>
      <div className="core-wrap">
        <Core />
        <button className="core-btn" onClick={() => (voice === 'speaking' ? interrupt() : void toggleListening())} aria-label="Talk to Jarvis" />
        <div className="core-label">
          <div className="name">{name.toUpperCase()}</div>
          <div className="state">{stateText}</div>
          <div className="hint">{hint}</div>
        </div>
      </div>
      <Conversation messages={messages} actions={actions} busy={busy} userName={user?.display_name ?? 'You'} assistant={name} />
      <p className="tagline">SMARTER • FASTER • ALWAYS WITH YOU</p>
      <CommandBar />
    </div>
  )
}

function Toolbar() {
  const { drawer, setDrawer, newConversation } = useStore(useShallow((s) => ({ drawer: s.drawer, setDrawer: s.setDrawer, newConversation: s.newConversation })))
  const items: [string, string][] = [['history', 'History'], ['tasks', 'Tasks'], ['notes', 'Notes'], ['reminders', 'Reminders'], ['memory', 'Memory'], ['files', 'Files'], ['inbox', 'Mail & Calendar'], ['settings', 'Settings']]
  return (
    <nav className="toolbar" aria-label="Jarvis sections">
      <button className="tb" onClick={newConversation} title="Start a new conversation">+ New</button>
      {items.map(([k, label]) => (
        <button key={k} className={`tb ${drawer === k ? 'active' : ''}`} onClick={() => setDrawer(drawer === k ? null : k)}>{label}</button>
      ))}
    </nav>
  )
}

function Conversation({ messages, actions, busy, assistant }: { messages: ReturnType<typeof useStore.getState>['messages']; actions: PendingAction[]; busy: boolean; userName: string; assistant: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.scrollTo({ top: ref.current.scrollHeight, behavior: 'smooth' })
  }, [messages.length, actions.length, busy])
  const visible = messages.filter((m) => m.role !== 'tool' && !(m.role === 'assistant' && !m.text && !m.tools?.length))
  return (
    <div className="convo" ref={ref} aria-live="polite">
      {visible.length === 0 && !busy && <div className="empty" style={{ textAlign: 'center', alignSelf: 'center' }}>Speak or type a command. Try “plan my day”, “remind me to call Harry at 5pm” or “what’s on my calendar?”</div>}
      {visible.map((m) => (
        <div key={m.id} className={`msg ${m.role}`}>
          {m.role === 'assistant' ? (
            <>
              {m.tools?.length ? <div className="meta">{m.tools.map((t) => TOOL_LABEL[t] ?? t.replace(/_/g, ' ')).join(' · ')}</div> : null}
              {m.text && <div dangerouslySetInnerHTML={md(m.text)} />}
            </>
          ) : (
            m.text
          )}
        </div>
      ))}
      {actions.map((a) => <ActionCard key={a.id} a={a} />)}
      {busy && <div className="thinking">{assistant.toUpperCase()} IS THINKING</div>}
    </div>
  )
}

function ActionCard({ a }: { a: PendingAction }) {
  const { decide, agentState } = useStore(useShallow((s) => ({ decide: s.decide, agentState: s.agentState })))
  const out = a.output == null ? '' : typeof a.output === 'string' ? a.output : JSON.stringify(a.output, null, 2)
  return (
    <div className={`action-card ${a.risk}`}>
      <div className="row">
        <span className="what">{a.summary}</span>
        <span className={`risk ${a.risk}`}>{a.risk} risk</span>
      </div>
      {a.state === 'waiting' && (
        <>
          {a.risk === 'high' && <div className="small muted">You will also confirm in a dialog on the computer.</div>}
          {agentState !== 'online' && <div className="small" style={{ color: 'var(--warn)' }}>The Local Agent is {agentState === 'unpaired' ? 'not paired' : 'offline'} — this cannot run until it is.</div>}
          <div className="row-gap">
            <button className="btn primary" onClick={() => void decide(a.id, true)}>Approve</button>
            <button className="btn danger" onClick={() => void decide(a.id, false)}>Deny</button>
          </div>
        </>
      )}
      {a.state === 'running' && <div className="small">Running…</div>}
      {(a.state === 'done' || a.state === 'failed' || a.state === 'denied') && (
        <div className="small" style={{ color: a.state === 'done' ? 'var(--ok)' : 'var(--danger)' }}>{a.state.toUpperCase()}</div>
      )}
      {out && a.state !== 'waiting' && <div className="out">{out.slice(0, 2000)}</div>}
    </div>
  )
}

function CommandBar() {
  const { send, busy, voice, toast } = useStore(useShallow((s) => ({ send: s.send, busy: s.busy, voice: s.voice, toast: s.toast })))
  const [text, setText] = useState('')
  const ta = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)
      if (e.code === 'Space' && !typing && !e.repeat && !document.querySelector('.drawer')) {
        e.preventDefault()
        void toggleListening()
      }
      if (e.key === 'Escape') interrupt()
      if (e.key === '/' && !typing) {
        e.preventDefault()
        ta.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const submit = () => {
    if (!text.trim() || busy) return
    void send(text)
    setText('')
    if (ta.current) ta.current.style.height = ''
  }

  const upload = async (f: File) => {
    const form = new FormData()
    form.append('file', f)
    try {
      const r = await api<{ id: number; name: string; chars: number }>('POST', '/files', undefined, { form })
      toast(`Uploaded ${r.name}`)
      setText((t) => (t ? t + ' ' : '') + `[document #${r.id} “${r.name}”] `)
      ta.current?.focus()
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error')
    }
  }

  return (
    <div className="cmdbar">
      <div className="inner">
        <button className="icon-btn" onClick={() => fileRef.current?.click()} aria-label="Attach a document" title="Attach a document">
          <PaperclipIcon />
        </button>
        <input ref={fileRef} type="file" hidden accept=".txt,.md,.csv,.json,.html,.xml,.log,.pdf,.docx,.xlsx,.png,.jpg,.jpeg,.webp" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = '' }} />
        <textarea
          ref={ta}
          rows={1}
          value={text}
          placeholder="TYPE A COMMAND…"
          aria-label="Command"
          onChange={(e) => {
            setText(e.target.value)
            e.target.style.height = 'auto'
            e.target.style.height = Math.min(120, e.target.scrollHeight) + 'px'
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              submit()
            }
          }}
        />
        {voice === 'speaking' ? (
          <button className="icon-btn stop" onClick={() => interrupt()} aria-label="Stop speaking" title="Stop speaking (Esc)"><StopIcon /></button>
        ) : (
          <button className={`icon-btn ${voice === 'listening' ? 'live' : ''}`} onClick={() => void toggleListening()} aria-label="Voice input" title="Voice (Space)"><MicIcon /></button>
        )}
        <button className="icon-btn" onClick={submit} disabled={!text.trim() || busy} aria-label="Send"><SendIcon /></button>
      </div>
    </div>
  )
}
