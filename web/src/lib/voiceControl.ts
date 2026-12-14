/**
 * Everything about *when* Jarvis listens.
 *
 * Listening modes (Settings → Voice, or the toggle in the Voice Control panel):
 *   push  — only when you click the mic / press Space.
 *   wake  — hands-free: say "Jarvis …" (or "Hey Jarvis") or clap twice.
 *           After answering a spoken question it keeps listening for a
 *           follow-up, so a conversation flows without touching anything.
 *   open  — always listening: everything you say is taken as a command
 *           (best in a quiet room). Jarvis stops listening while it speaks so
 *           it does not hear itself.
 * Double clap works in every mode except push (unless you turn it off): it
 * wakes Jarvis up, or interrupts him while he is speaking.
 */
import { requestReply, wakeReply } from './ack'
import { str } from './api'
import { ctx, listenOnce, stopSpeaking, wakeWord, type ListenHandle } from './speech'
import { useStore } from './store'

export type ListenMode = 'push' | 'wake' | 'open'

let current: ListenHandle | null = null
let stopEars: (() => void) | null = null
let followUp = false
let started = false
let lastError = ''
let lastErrorAt = 0

export const listenMode = (): ListenMode => {
  const m = str(useStore.getState().settings, 'listen_mode', 'push')
  return m === 'wake' || m === 'open' ? m : 'push'
}

const title = () => str(useStore.getState().settings, 'user_title', 'Sir')
const acknowledging = () => str(useStore.getState().settings, 'acknowledge', '1') === '1'
const localHour = () => Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: str(useStore.getState().settings, 'timezone', 'UTC') }).format(new Date()))

/** Send a spoken request; when Jarvis was called by name or clap, acknowledge it out loud first. */
async function sendSpoken(text: string, acknowledge: boolean) {
  const sending = useStore.getState().send(text, { speak: true })
  const ack = acknowledge && acknowledging() ? requestReply(text, title()) : null
  if (ack) void useStore.getState().say(ack)
  await sending
}

/**
 * Click-to-talk (mic button, Space, the core) and calls by name / double clap.
 * `called` = Jarvis was summoned, so he answers "Yes, Sir?" before listening.
 * Clicking again stops early.
 */
export async function toggleListening(called?: 'name' | 'clap') {
  const st = useStore.getState()
  if (st.voice === 'listening' && current) {
    current.stop()
    return
  }
  if (st.voice === 'speaking') stopSpeaking()
  if (st.busy) return
  const hadEars = !!stopEars
  pauseEars()
  if (called && acknowledging()) {
    useStore.setState({ voice: 'speaking' })
    await useStore.getState().say(wakeReply(title(), localHour(), called === 'clap'))
  }
  useStore.setState({ voice: 'listening', interim: '' })
  // Let the background recogniser release the microphone first.
  if (hadEars) await new Promise((r) => setTimeout(r, 250))
  const lang = str(st.settings, 'speech_lang', 'en-GB')
  const { handle, result } = listenOnce(lang, (t) => useStore.setState({ interim: t }), (l) => useStore.setState({ level: l }))
  current = handle
  try {
    const text = await result
    current = null
    useStore.setState({ level: 0 })
    if (text) {
      followUp = listenMode() !== 'push'
      await sendSpoken(text, !!called)
    } else {
      followUp = false
      useStore.setState({ voice: 'idle', interim: '' })
    }
  } catch (e) {
    current = null
    followUp = false
    useStore.setState({ voice: 'idle', interim: '', level: 0 })
    // Hands-free triggers must not spam the screen: report a given failure once a minute.
    const msg = e instanceof Error ? e.message : String(e)
    if (Date.now() - lastErrorAt > 60000 || msg !== lastError) useStore.getState().toast(msg, 'error')
    lastError = msg
    lastErrorAt = Date.now()
  }
}

export function interrupt() {
  stopSpeaking()
  current?.abort()
  current = null
  followUp = false
  useStore.setState({ voice: useStore.getState().busy ? 'thinking' : 'idle', level: 0 })
}

// ------------------------------------------------------------------ ears

function pauseEars() {
  stopEars?.()
  stopEars = null
}

function startEars() {
  if (stopEars) return
  const mode = listenMode()
  if (mode === 'push') return
  const st = useStore.getState()
  const lang = str(st.settings, 'speech_lang', 'en-GB')
  if (mode === 'wake') {
    stopEars = wakeWord(lang, str(st.settings, 'assistant_name', 'Jarvis'), (rest) => {
      stopEars = null
      if (rest.split(/\s+/).filter(Boolean).length >= 2) {
        followUp = true
        void sendSpoken(rest, true)
      } else {
        void toggleListening('name')
      }
    })
  } else {
    stopEars = wakeWord(lang, '', (text) => {
      stopEars = null
      if (text.trim().length > 1) void useStore.getState().send(text, { speak: true })
    })
  }
}

/** Called whenever the voice state or settings change. */
function syncEars() {
  const { voice, busy, actions } = useStore.getState()
  const waitingForApproval = actions.some((a) => a.state === 'waiting')
  if (voice === 'idle' && !busy) {
    setTimeout(() => {
      const s = useStore.getState()
      if (s.voice !== 'idle' || s.busy) return // e.g. the answer is about to be spoken
      if (followUp && listenMode() !== 'push' && !waitingForApproval) {
        followUp = false
        void toggleListening()
      } else {
        startEars()
      }
    }, 450)
  } else {
    pauseEars()
  }
}

// ------------------------------------------------------------------ claps

let clapNode: AudioWorkletNode | null = null
let clapStream: MediaStream | null = null
let lastClap = 0

async function startClaps() {
  if (clapNode) return
  try {
    const ac = ctx()
    await ac.audioWorklet.addModule('/clap-worklet.js')
    clapStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
    const src = ac.createMediaStreamSource(clapStream)
    clapNode = new AudioWorkletNode(ac, 'clap-detector')
    clapNode.port.onmessage = (e) => {
      if (e.data?.type !== 'clap') return
      const t = performance.now()
      const gap = t - lastClap
      lastClap = t
      if (gap > 150 && gap < 900) {
        lastClap = 0
        onDoubleClap()
      }
    }
    src.connect(clapNode)
    useStore.setState({ clapActive: true })
  } catch (e) {
    stopClaps()
    console.warn('Clap detection unavailable', e)
  }
}

function stopClaps() {
  clapNode?.disconnect()
  clapNode = null
  clapStream?.getTracks().forEach((t) => t.stop())
  clapStream = null
  useStore.setState({ clapActive: false })
}

function onDoubleClap() {
  const { voice } = useStore.getState()
  if (voice === 'speaking') return interrupt()
  if (voice === 'idle') {
    void toggleListening('clap')
  }
}

// ------------------------------------------------------------------ setup

/** Apply the current settings. Safe to call repeatedly. */
export function applyVoiceSettings() {
  const s = useStore.getState().settings
  const mode = listenMode()
  const clapsWanted = mode !== 'push' && str(s, 'clap_wake', '1') === '1'
  if (clapsWanted) void startClaps()
  else stopClaps()
  pauseEars()
  syncEars()
}

/** Start once after sign-in. Browsers only allow audio after a first click or key press. */
export function initVoice() {
  if (started) return
  started = true
  useStore.subscribe((s, prev) => {
    if (s.voice !== prev.voice || s.busy !== prev.busy || s.actions !== prev.actions) syncEars()
  })
  const unlock = () => {
    const ac = ctx()
    void ac.resume().then(() => {
      if (ac.state !== 'running' || useStore.getState().audioUnlocked) return
      useStore.setState({ audioUnlocked: true })
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
      applyVoiceSettings()
    })
  }
  window.addEventListener('pointerdown', unlock)
  window.addEventListener('keydown', unlock)
  applyVoiceSettings()
  setTimeout(unlock, 300)
}
