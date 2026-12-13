/**
 * Client for the Jarvis Local Agent running on this computer
 * (http://127.0.0.1:8787). The pairing token stays in this browser only.
 */
const TOKEN_KEY = 'jarvis.agentToken'

export const agentToken = {
  get: () => {
    try {
      return localStorage.getItem(TOKEN_KEY) || ''
    } catch {
      return ''
    }
  },
  set: (t: string) => {
    try {
      if (t) localStorage.setItem(TOKEN_KEY, t.trim())
      else localStorage.removeItem(TOKEN_KEY)
    } catch {
      /* storage unavailable */
    }
  },
}

export interface AgentResult { status: 'done' | 'denied' | 'failed'; output: unknown }

async function call<T>(base: string, path: string, init: RequestInit = {}, timeoutMs = 15000): Promise<T> {
  const token = agentToken.get()
  if (!token) throw new Error('The Local Agent is not paired. Open Settings → Computer.')
  const res = await fetch(base.replace(/\/$/, '') + path, {
    ...init,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(init.headers || {}) },
    signal: AbortSignal.timeout(timeoutMs),
    // Chrome's Local Network Access: this is a request to the user's own machine.
    ...({ targetAddressSpace: 'loopback' } as object),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((data as { error?: string }).error || `Agent error ${res.status}`)
  return data as T
}

export const agent = {
  health: async (base: string) => {
    const res = await fetch(base.replace(/\/$/, '') + '/health', { signal: AbortSignal.timeout(3000), ...({ targetAddressSpace: 'loopback' } as object) })
    return (await res.json()) as { agent: string; version: string }
  },
  status: <T>(base: string) => call<T>(base, '/status'),
  capabilities: (base: string) => call<{ version: string; allowCommands: boolean; fileRoots: string[]; scripts: string[]; llm: { engine?: string; model?: string } }>(base, '/capabilities'),
  /** Run an action. `approved` must reflect a real user decision. High-risk actions also show a native dialog. */
  action: (base: string, type: string, params: unknown, approved: boolean) =>
    call<AgentResult>(base, '/action', { method: 'POST', body: JSON.stringify({ type, params, approved }) }, 120000),
  llm: (base: string, body: unknown) => call<{ message: Record<string, unknown> }>(base, '/llm/chat', { method: 'POST', body: JSON.stringify(body) }, 300000),
  models: (base: string) => call<{ models: string[] }>(base, '/llm/models'),
}
