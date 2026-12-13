import { str } from './api'
import { listenOnce, stopSpeaking, wakeWord, type ListenHandle } from './speech'
import { useStore } from './store'

let current: ListenHandle | null = null
let stopWake: (() => void) | null = null

/** Push-to-talk / click-to-talk. Clicking again stops early. */
export async function toggleListening() {
  const st = useStore.getState()
  if (st.voice === 'listening' && current) {
    current.stop()
    return
  }
  if (st.voice === 'speaking') stopSpeaking()
  pauseWake()
  useStore.setState({ voice: 'listening', interim: '' })
  const lang = str(st.settings, 'speech_lang', 'en-GB')
  const { handle, result } = listenOnce(lang, (t) => useStore.setState({ interim: t }), (l) => useStore.setState({ level: l }))
  current = handle
  try {
    const text = await result
    current = null
    useStore.setState({ level: 0 })
    if (text) await useStore.getState().send(text, { speak: true })
    else useStore.setState({ voice: 'idle', interim: '' })
  } catch (e) {
    current = null
    useStore.setState({ voice: 'idle', interim: '', level: 0 })
    useStore.getState().toast(e instanceof Error ? e.message : String(e), 'error')
  } finally {
    resumeWake()
  }
}

export function interrupt() {
  stopSpeaking()
  current?.abort()
  current = null
  useStore.setState({ voice: useStore.getState().busy ? 'thinking' : 'idle', level: 0 })
}

/** "Hey Jarvis" wake word (optional, Settings → Voice). */
export function startWake() {
  const st = useStore.getState()
  if (str(st.settings, 'wake_word') !== '1' || stopWake) return
  const name = str(st.settings, 'assistant_name', 'Jarvis')
  stopWake = wakeWord(str(st.settings, 'speech_lang', 'en-GB'), name, (rest) => {
    stopWake = null
    if (rest.split(/\s+/).length >= 2) {
      void useStore.getState().send(rest, { speak: true }).finally(resumeWake)
    } else {
      void toggleListening()
    }
  })
}

export function pauseWake() {
  stopWake?.()
  stopWake = null
}

function resumeWake() {
  setTimeout(() => {
    const v = useStore.getState().voice
    if (v === 'idle') startWake()
    else setTimeout(resumeWake, 1500)
  }, 800)
}
