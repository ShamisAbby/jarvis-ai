import { useShallow } from 'zustand/react/shallow'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { api, del, get, patch, post, type Conversation, type FileItem, type Memory, type Note, type Reminder, type Task } from '../lib/api'
import { useStore } from '../lib/store'
import { CloseIcon } from './Icons'
import { SettingsPage } from './Settings'

const TITLES: Record<string, string> = {
  history: 'CONVERSATIONS', tasks: 'TASKS', notes: 'NOTES', reminders: 'REMINDERS', memory: 'MEMORY', files: 'DOCUMENTS', inbox: 'MAIL & CALENDAR', settings: 'SETTINGS',
}

export function Drawer() {
  const { drawer, setDrawer } = useStore(useShallow((s) => ({ drawer: s.drawer, setDrawer: s.setDrawer })))
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setDrawer(null)
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [setDrawer])
  if (!drawer) return null
  return (
    <>
      <div className="drawer-shade" onClick={() => setDrawer(null)} />
      <aside className="drawer" role="dialog" aria-label={TITLES[drawer]}>
        <header>
          <h3>{TITLES[drawer]}</h3>
          <button className="icon-btn" onClick={() => setDrawer(null)} aria-label="Close"><CloseIcon /></button>
        </header>
        {drawer === 'settings' ? <SettingsPage /> : (
          <div className="body">
            {drawer === 'history' && <History />}
            {drawer === 'tasks' && <Tasks />}
            {drawer === 'notes' && <Notes />}
            {drawer === 'reminders' && <Reminders />}
            {drawer === 'memory' && <Memories />}
            {drawer === 'files' && <Files />}
            {drawer === 'inbox' && <Inbox />}
          </div>
        )}
      </aside>
    </>
  )
}

/** Small data hook with reload + error toast. */
function useData<T>(path: string, deps: unknown[] = []) {
  const toast = useStore((s) => s.toast)
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState('')
  const reload = useCallback(() => {
    get<T>(path).then((d) => { setData(d); setError('') }).catch((e) => setError(e.message))
  }, [path])
  useEffect(reload, [reload, ...deps])
  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    try {
      await fn()
      if (ok) toast(ok)
      reload()
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error')
    }
  }
  return { data, error, reload, act }
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '')
const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : null)
const Err = ({ e }: { e: string }) => (e ? <p className="err">{e}</p> : null)

function History() {
  const [q, setQ] = useState('')
  const { data, error, act } = useData<Conversation[]>(`/conversations${q ? '?q=' + encodeURIComponent(q) : ''}`, [q])
  const { openConversation, conversationId, newConversation } = useStore(useShallow((s) => ({ openConversation: s.openConversation, conversationId: s.conversationId, newConversation: s.newConversation })))
  return (
    <div className="list">
      <input className="input" placeholder="Search conversations…" value={q} onChange={(e) => setQ(e.target.value)} />
      <Err e={error} />
      {data?.length === 0 && <p className="empty">No conversations yet.</p>}
      {data?.map((c) => (
        <div key={c.id} className="item">
          <div className="row">
            <button className="link" style={{ textAlign: 'left', fontWeight: c.id === conversationId ? 700 : 500 }} onClick={() => void openConversation(c.id)}>{c.title}</button>
            <span className="small muted">{when(c.updated_at)}</span>
          </div>
          <div className="row-gap">
            <button className="btn sm" onClick={() => { const t = prompt('Rename conversation', c.title); if (t) void act(() => patch(`/conversations/${c.id}`, { title: t })) }}>Rename</button>
            <button className="btn sm danger" onClick={() => { if (confirm(`Delete “${c.title}”? This cannot be undone.`)) void act(async () => { await del(`/conversations/${c.id}`); if (c.id === conversationId) newConversation() }, 'Conversation deleted') }}>Delete</button>
          </div>
        </div>
      ))}
    </div>
  )
}

function Tasks() {
  const [filter, setFilter] = useState<'open' | 'done' | 'all'>('open')
  const { data, error, act } = useData<Task[]>(`/tasks?status=${filter}`, [filter])
  const [title, setTitle] = useState('')
  const [due, setDue] = useState('')
  const [priority, setPriority] = useState('normal')
  return (
    <div className="list">
      <form className="form" onSubmit={(e) => { e.preventDefault(); if (title.trim()) void act(() => post('/tasks', { title, due_at: fromLocalInput(due), priority }), 'Task added').then(() => { setTitle(''); setDue('') }) }}>
        <input className="input" placeholder="New task…" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} />
        <div className="row-gap">
          <input className="input" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} style={{ flex: 1 }} aria-label="Due date" />
          <select className="select" value={priority} onChange={(e) => setPriority(e.target.value)} style={{ width: 120 }} aria-label="Priority">
            <option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option>
          </select>
          <button className="btn primary" disabled={!title.trim()}>Add</button>
        </div>
      </form>
      <div className="row-gap">
        {(['open', 'done', 'all'] as const).map((f) => <button key={f} className={`tb ${filter === f ? 'active' : ''}`} onClick={() => setFilter(f)}>{f}</button>)}
      </div>
      <Err e={error} />
      {data?.length === 0 && <p className="empty">Nothing here. Ask Jarvis: “add a task to…”</p>}
      {data?.map((t) => (
        <div key={t.id} className={`item ${t.status === 'done' ? 'done' : ''}`}>
          <div className="row">
            <label className="check">
              <input type="checkbox" checked={t.status === 'done'} onChange={() => void act(() => patch(`/tasks/${t.id}`, { status: t.status === 'done' ? 'open' : 'done' }))} />
              <span className="title">{t.title}</span>
            </label>
            {t.priority !== 'normal' && <span className={`risk ${t.priority === 'high' ? 'high' : 'low'}`}>{t.priority}</span>}
          </div>
          {t.notes && <div className="small muted">{t.notes}</div>}
          <div className="row">
            <span className="small" style={{ color: t.due_at && t.status === 'open' && new Date(t.due_at) < new Date() ? 'var(--danger)' : 'var(--muted)' }}>{t.due_at ? 'Due ' + when(t.due_at) : 'No due date'}</span>
            <button className="btn sm danger" onClick={() => { if (confirm('Delete this task?')) void act(() => del(`/tasks/${t.id}`)) }}>Delete</button>
          </div>
        </div>
      ))}
    </div>
  )
}

function Notes() {
  const [q, setQ] = useState('')
  const { data, error, act } = useData<Note[]>(`/notes${q ? '?q=' + encodeURIComponent(q) : ''}`, [q])
  const [edit, setEdit] = useState<Partial<Note> | null>(null)
  if (edit) {
    return (
      <form className="form" onSubmit={(e) => {
        e.preventDefault()
        const body = { title: edit.title, body: edit.body ?? '', tags: edit.tags ?? '', pinned: !!edit.pinned }
        void act(() => (edit.id ? patch(`/notes/${edit.id}`, body) : post('/notes', body)), 'Note saved').then(() => setEdit(null))
      }}>
        <div className="field"><label>Title</label><input className="input" required maxLength={200} value={edit.title ?? ''} onChange={(e) => setEdit({ ...edit, title: e.target.value })} /></div>
        <div className="field"><label>Note</label><textarea className="textarea" style={{ minHeight: 260 }} value={edit.body ?? ''} onChange={(e) => setEdit({ ...edit, body: e.target.value })} /></div>
        <div className="field"><label>Tags</label><input className="input" value={edit.tags ?? ''} onChange={(e) => setEdit({ ...edit, tags: e.target.value })} placeholder="work, ideas" /></div>
        <label className="check"><input type="checkbox" checked={!!edit.pinned} onChange={(e) => setEdit({ ...edit, pinned: e.target.checked })} /> Pinned</label>
        <div className="row-gap"><button className="btn primary">Save</button><button type="button" className="btn" onClick={() => setEdit(null)}>Cancel</button></div>
      </form>
    )
  }
  return (
    <div className="list">
      <div className="row-gap">
        <input className="input" style={{ flex: 1 }} placeholder="Search notes…" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn primary" onClick={() => setEdit({})}>New note</button>
      </div>
      <Err e={error} />
      {data?.length === 0 && <p className="empty">No notes yet.</p>}
      {data?.map((n) => (
        <div key={n.id} className="item">
          <div className="row"><span className="title">{n.pinned ? '📌 ' : ''}{n.title}</span><span className="small muted">{when(n.updated_at)}</span></div>
          <div className="small" style={{ whiteSpace: 'pre-wrap', maxHeight: 90, overflow: 'hidden', color: '#bcd' }}>{n.body}</div>
          {n.tags && <div className="small muted">#{n.tags.split(',').map((t) => t.trim()).join(' #')}</div>}
          <div className="row-gap">
            <button className="btn sm" onClick={() => setEdit(n)}>Edit</button>
            <button className="btn sm danger" onClick={() => { if (confirm(`Delete “${n.title}”?`)) void act(() => del(`/notes/${n.id}`), 'Note deleted') }}>Delete</button>
          </div>
        </div>
      ))}
    </div>
  )
}

function Reminders() {
  const { data, error, act } = useData<Reminder[]>('/reminders')
  const [text, setText] = useState('')
  const [due, setDue] = useState('')
  return (
    <div className="list">
      <form className="form" onSubmit={(e) => { e.preventDefault(); void act(() => post('/reminders', { text, due_at: fromLocalInput(due) }), 'Reminder set').then(() => { setText(''); setDue('') }) }}>
        <input className="input" placeholder="Remind me to…" value={text} onChange={(e) => setText(e.target.value)} required maxLength={500} />
        <div className="row-gap">
          <input className="input" type="datetime-local" required value={due} onChange={(e) => setDue(e.target.value)} style={{ flex: 1 }} aria-label="When" />
          <button className="btn primary" disabled={!text || !due}>Set</button>
        </div>
      </form>
      <p className="small muted">Reminders pop up and are spoken while Jarvis is open in a tab. Allow notifications to see them even when the tab is in the background.</p>
      <Err e={error} />
      {data?.length === 0 && <p className="empty">No reminders.</p>}
      {data?.map((r) => (
        <div key={r.id} className={`item ${r.status === 'fired' ? 'done' : ''}`}>
          <div className="row"><span className="title">{r.text}</span><span className="small muted">{r.status}</span></div>
          <div className="row">
            <span className="small muted">{when(r.due_at)}</span>
            <span className="row-gap">
              {r.status === 'fired' && <button className="btn sm" onClick={() => void act(() => patch(`/reminders/${r.id}`, { due_at: new Date(Date.now() + 10 * 60000).toISOString() }), 'Snoozed 10 minutes')}>Snooze 10m</button>}
              <button className="btn sm danger" onClick={() => void act(() => del(`/reminders/${r.id}`))}>Delete</button>
            </span>
          </div>
        </div>
      ))}
    </div>
  )
}

function Memories() {
  const { data, error, act } = useData<Memory[]>('/memories')
  const [text, setText] = useState('')
  const [cat, setCat] = useState('general')
  return (
    <div className="list">
      <p className="small muted">What Jarvis remembers about you. It is included in every conversation. Jarvis adds to it when you tell it something worth keeping.</p>
      <form className="row-gap" onSubmit={(e) => { e.preventDefault(); void act(() => post('/memories', { content: text, category: cat }), 'Remembered').then(() => setText('')) }}>
        <input className="input" style={{ flex: 1 }} placeholder="e.g. Prefers meetings after 10am" value={text} onChange={(e) => setText(e.target.value)} required maxLength={1000} />
        <select className="select" style={{ width: 120 }} value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category">
          {['general', 'preference', 'person', 'project', 'work'].map((c) => <option key={c}>{c}</option>)}
        </select>
        <button className="btn primary">Add</button>
      </form>
      <Err e={error} />
      {data?.length === 0 && <p className="empty">Nothing remembered yet.</p>}
      {data?.map((m) => (
        <div key={m.id} className="item">
          <div className="row"><span>{m.content}</span><span className="tag">{m.category}</span></div>
          <div className="row-gap">
            <button className="btn sm" onClick={() => { const t = prompt('Edit memory', m.content); if (t) void act(() => patch(`/memories/${m.id}`, { content: t })) }}>Edit</button>
            <button className="btn sm danger" onClick={() => void act(() => del(`/memories/${m.id}`), 'Forgotten')}>Forget</button>
          </div>
        </div>
      ))}
    </div>
  )
}

function Files() {
  const { data, error, act } = useData<FileItem[]>('/files')
  const { send, setDrawer } = useStore(useShallow((s) => ({ send: s.send, setDrawer: s.setDrawer })))
  const upload = (f: File) => {
    const form = new FormData()
    form.append('file', f)
    void act(() => api('POST', '/files', undefined, { form }), `Uploaded ${f.name}`)
  }
  const download = async (f: FileItem) => {
    const blob = await api<Blob>('GET', `/files/${f.id}/download`, undefined, { raw: true })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = f.name
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  }
  return (
    <div className="list">
      <label className="btn primary" style={{ textAlign: 'center' }}>
        Upload a document
        <input type="file" hidden accept=".txt,.md,.csv,.json,.html,.xml,.log,.pdf,.docx,.xlsx,.png,.jpg,.jpeg,.webp" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = '' }} />
      </label>
      <p className="small muted">PDF, Word, Excel, text, Markdown, CSV, JSON and images, up to 25 MB. Jarvis can read and summarise text documents.</p>
      <Err e={error} />
      {data?.length === 0 && <p className="empty">No documents yet.</p>}
      {data?.map((f) => (
        <div key={f.id} className="item">
          <div className="row"><span className="title">{f.name}</span><span className="small muted">{(f.size / 1024).toFixed(0)} KB</span></div>
          <div className="row-gap">
            {f.has_text && <button className="btn sm" onClick={() => { setDrawer(null); void send(`Summarise document #${f.id} (“${f.name}”) and list the key points.`) }}>Ask Jarvis</button>}
            <button className="btn sm" onClick={() => void download(f)}>Download</button>
            <button className="btn sm danger" onClick={() => { if (confirm(`Delete ${f.name}?`)) void act(() => del(`/files/${f.id}`), 'Deleted') }}>Delete</button>
          </div>
        </div>
      ))}
    </div>
  )
}

interface MailItem { uid: number; from: string; subject: string; date: string; unread: boolean }
interface CalEvent { title: string; location: string; all_day: boolean; start: string; end: string }

function Inbox() {
  const [tab, setTab] = useState<'calendar' | 'mail'>('calendar')
  const { send, setDrawer } = useStore(useShallow((s) => ({ send: s.send, setDrawer: s.setDrawer })))
  const cal = useData<{ configured: boolean; events: CalEvent[] }>('/calendar?days=14')
  const [mail, setMail] = useState<MailItem[] | null>(null)
  const [mailErr, setMailErr] = useState('')
  useEffect(() => {
    if (tab === 'mail' && mail === null) get<MailItem[]>('/mail?limit=20').then(setMail).catch((e) => setMailErr(e.message))
  }, [tab, mail])
  let body: ReactNode
  if (tab === 'calendar') {
    body = cal.error ? <Err e={cal.error} /> : !cal.data ? <p className="empty">Loading…</p> : !cal.data.configured ? (
      <p className="empty">No calendar connected. In Google Calendar open Settings → your calendar → “Secret address in iCal format”, then paste it in Jarvis → Settings → Integrations.</p>
    ) : cal.data.events.length === 0 ? <p className="empty">Nothing scheduled in the next two weeks.</p> : cal.data.events.map((e, i) => (
      <div key={i} className="item">
        <div className="row"><span className="title">{e.title}</span><span className="small muted">{e.all_day ? new Date(e.start).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) : when(e.start)}</span></div>
        {e.location && <div className="small muted">{e.location}</div>}
      </div>
    ))
  } else {
    body = mailErr ? <Err e={mailErr} /> : !mail ? <p className="empty">Connecting to mailbox…</p> : mail.length === 0 ? <p className="empty">Inbox is empty.</p> : mail.map((m) => (
      <div key={m.uid} className="item">
        <div className="row"><span className="title" style={{ fontWeight: m.unread ? 700 : 500 }}>{m.subject}</span><span className="small muted">{when(m.date)}</span></div>
        <div className="row"><span className="small muted">{m.from}</span><button className="btn sm" onClick={() => { setDrawer(null); void send(`Read email uid ${m.uid} and summarise it. Suggest a reply if one is needed.`) }}>Summarise</button></div>
      </div>
    ))
  }
  return (
    <div className="list">
      <div className="row-gap">
        <button className={`tb ${tab === 'calendar' ? 'active' : ''}`} onClick={() => setTab('calendar')}>Calendar</button>
        <button className={`tb ${tab === 'mail' ? 'active' : ''}`} onClick={() => setTab('mail')}>Mail</button>
      </div>
      {body}
    </div>
  )
}
