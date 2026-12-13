/** Typed client for the Jarvis PHP API. Session = HttpOnly cookie + CSRF header. */

let csrf = ''
export const setCsrf = (token: string) => {
  csrf = token
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public data?: unknown) {
    super(message)
  }
}

let onUnauthorized: () => void = () => {}
export const setUnauthorizedHandler = (fn: () => void) => {
  onUnauthorized = fn
}

export async function api<T = unknown>(method: string, path: string, body?: unknown, opts: { raw?: boolean; form?: FormData } = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (method !== 'GET') headers['X-Jarvis-CSRF'] = csrf
  let payload: BodyInit | undefined
  if (opts.form) payload = opts.form
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    payload = JSON.stringify(body)
  }
  let res: Response
  try {
    res = await fetch('/api' + path, { method, headers, body: payload, credentials: 'same-origin' })
  } catch {
    throw new ApiError(0, 'Cannot reach the Jarvis server. Check your connection.')
  }
  if (opts.raw) {
    if (!res.ok) {
      const data = await res.json().catch(() => ({}))
      throw new ApiError(res.status, (data as { error?: string }).error || `HTTP ${res.status}`)
    }
    return (await res.blob()) as T
  }
  const data = await res.json().catch(() => ({ error: `Unexpected response (HTTP ${res.status})` }))
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/auth/')) onUnauthorized()
    throw new ApiError(res.status, (data as { error?: string }).error || `HTTP ${res.status}`, data)
  }
  return data as T
}

export const get = <T>(p: string) => api<T>('GET', p)
export const post = <T>(p: string, b?: unknown) => api<T>('POST', p, b ?? {})
export const patch = <T>(p: string, b: unknown) => api<T>('PATCH', p, b)
export const del = <T>(p: string) => api<T>('DELETE', p)

// ---------- shared types ----------
export interface User { id: number; username: string; display_name: string }
export interface AuthStatus { configured: boolean; needs_setup: boolean; signed_in: boolean; user: User | null; csrf: string | null }
export interface Message { id: number; role: 'user' | 'assistant' | 'tool'; text: string; name?: string; tools?: string[]; created_at: string }
export interface Action { id: number; type: string; params: Record<string, unknown>; risk: 'low' | 'medium' | 'high'; summary: string }
export interface ChatResult {
  conversation_id: number
  status: 'done' | 'action_required' | 'relay'
  reply?: string
  messages: Message[]
  actions?: Action[]
  relay?: { model: string; messages: unknown[]; tools: unknown[]; temperature: number }
}
export interface Conversation { id: number; title: string; updated_at: string }
export interface Task { id: number; title: string; notes: string | null; status: 'open' | 'done'; priority: 'low' | 'normal' | 'high'; due_at: string | null; created_at: string }
export interface Note { id: number; title: string; body: string; tags: string; pinned: boolean; updated_at: string }
export interface Reminder { id: number; text: string; due_at: string; status: string }
export interface Memory { id: number; content: string; category: string; updated_at: string }
export interface FileItem { id: number; name: string; mime: string; size: number; has_text: boolean; created_at: string }
export interface SecretState { set: boolean; source: 'user' | 'server' | 'none' }
export type Settings = Record<string, string | SecretState>
export const str = (s: Settings | null, k: string, fallback = ''): string => {
  const v = s?.[k]
  return typeof v === 'string' ? v : fallback
}
export interface Weather { place: string; temperature: number; feels_like: number; humidity: number; wind_kmh: number; code: number; is_day: boolean; condition: string; forecast: { date: string; min: number; max: number; rain_chance: number; condition: string }[] }
export interface SysStatus { source: 'agent' | 'server'; os?: string; hostname?: string; user?: string; uptime_sec?: number; cpu: number | null; memory: number | null; disk: number | null; net_rx_bps?: number; net_tx_bps?: number; battery?: { percent: number; charging: boolean; plugged: boolean } | null; php?: string; platform?: string }
