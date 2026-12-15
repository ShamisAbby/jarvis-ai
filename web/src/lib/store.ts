import { meter } from './meter'
import { create } from 'zustand'
import { agent, agentToken } from './agent'
import { ApiError, get, patch, post, setCsrf, str, type Action, type AuthStatus, type ChatResult, type Message, type Settings, type SysStatus, type User } from './api'
import { speak, stopSpeaking } from './speech'

export type VoiceState = 'idle' | 'listening' | 'thinking' | 'speaking'
export type AgentState = 'unpaired' | 'offline' | 'online'

export interface PendingAction extends Action {
  state: 'waiting' | 'running' | 'done' | 'denied' | 'failed'
  output?: unknown
}

interface Toast { id: number; text: string; kind: 'info' | 'error' | 'reminder' }

interface Store {
  auth: AuthStatus | null
  user: User | null
  settings: Settings | null
  conversationId: number | null
  messages: Message[]
  actions: PendingAction[]
  busy: boolean
  voice: VoiceState
  interim: string
  agentState: AgentState
  agentVersion: string
  sys: SysStatus | null
  netHistory: { rx: number; tx: number }[]
  drawer: string | null
  settingsTab: string
  toasts: Toast[]
  clapActive: boolean
  audioUnlocked: boolean
  lastReply: string

  setAuth: (a: AuthStatus) => void
  loadSettings: () => Promise<void>
  saveSettings: (s: Record<string, unknown>) => Promise<void>
  setVoice: (v: VoiceState) => void
  setInterim: (t: string) => void
  setDrawer: (d: string | null, tab?: string) => void
  toast: (text: string, kind?: Toast['kind']) => void
  dismissToast: (id: number) => void
  newConversation: () => void
  openConversation: (id: number) => Promise<void>
  send: (text: string, opts?: { speak?: boolean }) => Promise<void>
  decide: (id: number, approve: boolean) => Promise<void>
  say: (text: string) => Promise<void>
  pollAgent: () => Promise<void>
  runQuick: (type: string, params: Record<string, unknown>) => Promise<string>
}

let toastId = 0
let speakAfter = false

export const useStore = create<Store>((set, getState) => ({
  auth: null,
  user: null,
  settings: null,
  conversationId: null,
  messages: [],
  actions: [],
  busy: false,
  voice: 'idle',
  interim: '',
  agentState: agentToken.get() ? 'offline' : 'unpaired',
  agentVersion: '',
  sys: null,
  netHistory: [],
  drawer: null,
  settingsTab: 'General',
  toasts: [],
  clapActive: false,
  audioUnlocked: false,
  lastReply: '',

  setAuth: (a) => {
    if (a.csrf) setCsrf(a.csrf)
    set({ auth: a, user: a.user })
  },
  loadSettings: async () => {
    const s = await get<Settings>('/settings')
    set({ settings: s })
    document.documentElement.style.setProperty('--hue', str(s, 'accent_hue', '190'))
  },
  saveSettings: async (changes) => {
    const s = await patch<Settings>('/settings', changes)
    set({ settings: s })
    document.documentElement.style.setProperty('--hue', str(s, 'accent_hue', '190'))
  },
  setVoice: (v) => set({ voice: v }),
  setInterim: (t) => set({ interim: t }),
  setDrawer: (d, tab) => set(tab ? { drawer: d, settingsTab: tab } : { drawer: d }),
  toast: (text, kind = 'info') => {
    if (getState().toasts.some((t) => t.text === text)) return // no duplicates
    const id = ++toastId
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, text, kind }] }))
    setTimeout(() => getState().dismissToast(id), kind === 'reminder' ? 30000 : 6000)
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  newConversation: () => {
    stopSpeaking()
    set({ conversationId: null, messages: [], actions: [], lastReply: '' })
  },

  openConversation: async (id) => {
    const c = await get<{ id: number; messages: Message[]; pending_actions: Action[] }>(`/conversations/${id}`)
    set({
      conversationId: c.id,
      messages: c.messages,
      actions: c.pending_actions.map((a) => ({ ...a, state: 'waiting' as const })),
      drawer: null,
    })
  },

  send: async (text, opts = {}) => {
    const t = text.trim()
    if (!t || getState().busy) return
    stopSpeaking()
    speakAfter = !!opts.speak
    const temp: Message = { id: -Date.now(), role: 'user', text: t, created_at: new Date().toISOString() }
    set((s) => ({ messages: [...s.messages.filter((m) => m.id > 0 || m.role !== 'user' || m.text !== t), temp], busy: true, voice: 'thinking', interim: '', actions: [] }))
    try {
      const r = await post<ChatResult>('/chat', { message: t, conversation_id: getState().conversationId ?? undefined })
      await handleResult(r)
    } catch (e) {
      fail(e)
    }
  },

  decide: async (id, approve) => {
    const a = getState().actions.find((x) => x.id === id)
    if (!a || a.state !== 'waiting') return
    if (!approve) {
      updateAction(id, { state: 'denied', output: 'Declined by user.' })
    } else {
      await executeAction(a, true)
    }
    await maybeSubmitActions()
  },

  say: async (text) => {
    const s = getState().settings
    set({ voice: 'speaking' })
    await speak(text, {
      engine: str(s, 'voice_engine', 'browser'),
      voiceName: str(s, 'voice_name'),
      rate: Number(str(s, 'voice_rate', '1')),
      pitch: Number(str(s, 'voice_pitch', '1')),
      lang: str(s, 'speech_lang', 'en-GB'),
    }, (l) => { meter.level = l })
    if (getState().voice === 'speaking') set({ voice: getState().busy ? 'thinking' : 'idle' })
  },

  pollAgent: async () => {
    const base = str(getState().settings, 'agent_url', 'http://127.0.0.1:8787')
    if (!agentToken.get()) {
      set({ agentState: 'unpaired' })
      return
    }
    try {
      const st = await agent.status<SysStatus>(base)
      set((s) => ({
        agentState: 'online',
        sys: st,
        netHistory: [...s.netHistory.slice(-59), { rx: st.net_rx_bps ?? 0, tx: st.net_tx_bps ?? 0 }],
      }))
    } catch {
      set({ agentState: 'offline' })
    }
  },

  /** Quick command buttons: the click itself is the approval. */
  runQuick: async (type, params) => {
    const base = str(getState().settings, 'agent_url', 'http://127.0.0.1:8787')
    if (getState().agentState !== 'online') throw new Error('The Local Agent is not connected. Open Settings → Computer.')
    const r = await agent.action(base, type, params, true)
    if (r.status !== 'done') throw new Error(typeof r.output === 'string' ? r.output : r.status)
    return typeof r.output === 'string' ? r.output : 'Done.'
  },
}))

function fail(e: unknown) {
  const msg = e instanceof Error ? e.message : String(e)
  useStore.setState({ busy: false, voice: 'idle' })
  useStore.getState().toast(msg, 'error')
  // Missing / rejected API key: take the user straight to where it is fixed.
  if (e instanceof ApiError && e.status === 424 && /API key|model/i.test(msg)) {
    useStore.getState().setDrawer('settings', /ElevenLabs/i.test(msg) ? 'Voice' : 'AI')
  }
}

function updateAction(id: number, patchObj: Partial<PendingAction>) {
  useStore.setState((s) => ({ actions: s.actions.map((a) => (a.id === id ? { ...a, ...patchObj } : a)) }))
}

async function handleResult(r: ChatResult): Promise<void> {
  const st = useStore.getState()
  useStore.setState((s) => ({
    conversationId: r.conversation_id,
    messages: [...s.messages.filter((m) => m.id > 0), ...r.messages.filter((m) => !s.messages.some((x) => x.id === m.id))],
  }))
  if (r.status === 'relay' && r.relay) {
    try {
      const base = str(st.settings, 'agent_url', 'http://127.0.0.1:8787')
      const res = await agent.llm(base, r.relay)
      const next = await post<ChatResult>(`/conversations/${r.conversation_id}/relay`, { message: res.message })
      return handleResult(next)
    } catch (e) {
      return fail(new Error(`Local model: ${e instanceof Error ? e.message : e}`))
    }
  }
  if (r.status === 'action_required' && r.actions) {
    useStore.setState({ actions: r.actions.map((a) => ({ ...a, state: 'waiting' as const })), voice: 'idle', busy: false })
    if (r.reply) speakIfWanted(r.reply)
    // Low-risk read-only actions run without asking; medium ones too if the
    // user chose that in Settings → Computer. High risk always waits for a click.
    const trustMedium = str(useStore.getState().settings, 'auto_approve_medium') === '1'
    for (const a of useStore.getState().actions) {
      if (a.risk === 'low') await executeAction(a, false)
      else if (a.risk === 'medium' && trustMedium && useStore.getState().agentState === 'online') await executeAction(a, true)
    }
    await maybeSubmitActions()
    return
  }
  useStore.setState({ busy: false, voice: 'idle', lastReply: r.reply ?? '' })
  if (r.reply) speakIfWanted(r.reply)
}

function speakIfWanted(text: string) {
  const s = useStore.getState().settings
  if (speakAfter || str(s, 'auto_speak', '1') === '1') void useStore.getState().say(text)
}

async function executeAction(a: PendingAction, approved: boolean) {
  const st = useStore.getState()
  const base = str(st.settings, 'agent_url', 'http://127.0.0.1:8787')
  if (st.agentState === 'unpaired') {
    updateAction(a.id, { state: 'failed', output: 'The Jarvis Local Agent is not paired with this browser, so nothing on the computer can be done.' })
    return
  }
  updateAction(a.id, { state: 'running' })
  try {
    const r = await agent.action(base, a.type, a.params, approved)
    updateAction(a.id, { state: r.status, output: r.output })
  } catch (e) {
    updateAction(a.id, { state: 'failed', output: e instanceof Error ? e.message : String(e) })
  }
}

let submitting = false
async function maybeSubmitActions() {
  const { actions, conversationId } = useStore.getState()
  if (submitting || !conversationId || actions.some((a) => a.state === 'waiting' || a.state === 'running')) return
  submitting = true
  useStore.setState({ voice: 'thinking', busy: true })
  try {
    const results = actions.map((a) => ({ id: a.id, status: a.state === 'done' ? 'done' : a.state === 'denied' ? 'denied' : 'failed', output: a.output ?? '' }))
    const r = await post<ChatResult>(`/conversations/${conversationId}/actions`, { results })
    useStore.setState({ actions: [] })
    await handleResult(r)
  } catch (e) {
    fail(e)
  } finally {
    submitting = false
  }
}
