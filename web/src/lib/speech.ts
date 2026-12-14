/**
 * Voice output and input.
 *
 * Output: the browser's speechSynthesis (free, offline) or server voices
 * (ElevenLabs / OpenAI) streamed as MP3 and analysed for the waveform.
 * Input: the Web Speech API where available (Chrome, Edge, Safari); otherwise
 * the microphone is recorded and transcribed by the server.
 */
import { api } from './api'

type Level = (v: number) => void

export function plainForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' (code omitted) ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'the link')
    .replace(/[*_#>|~]+/g, '')
    .replace(/\n{2,}/g, '. ')
    .replace(/\s+/g, ' ')
    .trim()
}

let audioEl: HTMLAudioElement | null = null
let audioCtx: AudioContext | null = null
let levelTimer = 0

export function ctx(): AudioContext {
  audioCtx ??= new AudioContext()
  if (audioCtx.state === 'suspended') void audioCtx.resume()
  return audioCtx
}

export function stopSpeaking() {
  window.speechSynthesis?.cancel()
  if (audioEl) {
    audioEl.pause()
    audioEl.src = ''
    audioEl = null
  }
  cancelAnimationFrame(levelTimer)
}

export function browserVoices(): SpeechSynthesisVoice[] {
  return window.speechSynthesis?.getVoices() ?? []
}

export interface SpeakOptions { engine: string; voiceName: string; rate: number; pitch: number; lang: string }

/** Resolves when speech finishes or is interrupted. Calls onLevel with 0..1 for the visualiser. */
export async function speak(text: string, o: SpeakOptions, onLevel: Level): Promise<void> {
  stopSpeaking()
  const clean = plainForSpeech(text).slice(0, 2900)
  if (!clean) return
  if (o.engine !== 'browser') {
    try {
      const blob = await api<Blob>('POST', '/voice/speak', { text: clean }, { raw: true })
      return await playBlob(blob, onLevel)
    } catch (e) {
      console.warn('Server voice failed, falling back to browser voice', e)
    }
  }
  return new Promise((resolve) => {
    const synth = window.speechSynthesis
    if (!synth) return resolve()
    const u = new SpeechSynthesisUtterance(clean)
    const voice = browserVoices().find((v) => v.name === o.voiceName) || pickVoice(o.lang)
    if (voice) u.voice = voice
    u.lang = voice?.lang || o.lang
    u.rate = o.rate || 1
    u.pitch = o.pitch || 1
    // speechSynthesis exposes no audio stream: animate from word boundaries.
    let pulse = 0
    const tick = () => {
      pulse *= 0.9
      onLevel(Math.min(1, 0.15 + pulse + Math.random() * 0.08))
      levelTimer = requestAnimationFrame(tick)
    }
    u.onboundary = () => {
      pulse = 0.6 + Math.random() * 0.3
    }
    u.onstart = () => tick()
    const done = () => {
      cancelAnimationFrame(levelTimer)
      onLevel(0)
      resolve()
    }
    u.onend = done
    u.onerror = done
    synth.speak(u)
  })
}

function pickVoice(lang: string): SpeechSynthesisVoice | undefined {
  const voices = browserVoices()
  const prefer = ['Daniel', 'Google UK English Male', 'Microsoft Ryan', 'Arthur', 'Oliver']
  return (
    voices.find((v) => prefer.some((p) => v.name.includes(p))) ||
    voices.find((v) => v.lang === lang) ||
    voices.find((v) => v.lang.startsWith(lang.slice(0, 2)))
  )
}

function playBlob(blob: Blob, onLevel: Level): Promise<void> {
  return new Promise((resolve) => {
    const el = new Audio(URL.createObjectURL(blob))
    audioEl = el
    const ac = ctx()
    const src = ac.createMediaElementSource(el)
    const an = ac.createAnalyser()
    an.fftSize = 256
    src.connect(an)
    an.connect(ac.destination)
    const buf = new Uint8Array(an.frequencyBinCount)
    const tick = () => {
      an.getByteTimeDomainData(buf)
      let sum = 0
      for (const v of buf) sum += ((v - 128) / 128) ** 2
      onLevel(Math.min(1, Math.sqrt(sum / buf.length) * 4))
      levelTimer = requestAnimationFrame(tick)
    }
    const done = () => {
      cancelAnimationFrame(levelTimer)
      onLevel(0)
      URL.revokeObjectURL(el.src)
      resolve()
    }
    el.onended = done
    el.onerror = done
    el.onpause = done
    void el.play().then(tick, done)
  })
}

// ---------------------------------------------------------------- input

type SR = typeof window extends { SpeechRecognition: infer T } ? T : unknown
interface Recognition extends EventTarget {
  lang: string; continuous: boolean; interimResults: boolean
  start(): void; stop(): void; abort(): void
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
}

export const hasBrowserStt = () => !!((window as unknown as { SpeechRecognition?: SR }).SpeechRecognition || (window as unknown as { webkitSpeechRecognition?: SR }).webkitSpeechRecognition)

function makeRecognition(): Recognition | null {
  const W = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition }
  const C = W.SpeechRecognition || W.webkitSpeechRecognition
  return C ? new C() : null
}

/** Microphone level meter (drives the waveform while listening). */
export async function micMeter(onLevel: Level, onSamples?: (s: Float32Array) => void): Promise<() => void> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
  const ac = ctx()
  const src = ac.createMediaStreamSource(stream)
  const an = ac.createAnalyser()
  an.fftSize = 512
  src.connect(an)
  const buf = new Float32Array(an.fftSize)
  let raf = 0
  const tick = () => {
    an.getFloatTimeDomainData(buf)
    let sum = 0
    for (const v of buf) sum += v * v
    onLevel(Math.min(1, Math.sqrt(sum / buf.length) * 6))
    onSamples?.(buf)
    raf = requestAnimationFrame(tick)
  }
  tick()
  return () => {
    cancelAnimationFrame(raf)
    stream.getTracks().forEach((t) => t.stop())
    onLevel(0)
  }
}

export interface ListenHandle { stop: () => void; abort: () => void }

/**
 * Listen for one utterance. onInterim shows live text; resolves with the final transcript ('' if nothing).
 */
export function listenOnce(lang: string, onInterim: (t: string) => void, onLevel: Level): { handle: ListenHandle; result: Promise<string> } {
  const rec = makeRecognition()
  let stopMeter: (() => void) | null = null
  micMeter(onLevel).then((s) => (stopMeter = s)).catch(() => {})
  const cleanup = () => stopMeter?.()
  if (!rec) {
    // Fallback: record and send to the server for transcription.
    let mr: MediaRecorder | null = null
    const result = new Promise<string>((resolve, reject) => {
      navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => {
        const chunks: Blob[] = []
        mr = new MediaRecorder(stream)
        mr.ondataavailable = (e) => chunks.push(e.data)
        mr.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop())
          cleanup()
          const blob = new Blob(chunks, { type: mr?.mimeType || 'audio/webm' })
          if (blob.size < 2000) return resolve('')
          const form = new FormData()
          form.append('audio', blob, 'speech.webm')
          try {
            const r = await api<{ text: string }>('POST', '/voice/transcribe', undefined, { form })
            resolve(r.text)
          } catch (e) {
            reject(e)
          }
        }
        mr.start()
        setTimeout(() => mr?.state === 'recording' && mr.stop(), 15000)
      }, reject)
    })
    return { handle: { stop: () => mr?.state === 'recording' && mr.stop(), abort: () => { mr?.stop(); cleanup() } }, result }
  }
  rec.lang = lang
  rec.continuous = false
  rec.interimResults = true
  let finalText = ''
  const result = new Promise<string>((resolve, reject) => {
    rec.onresult = (e) => {
      let interim = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i]
        if (r.isFinal) finalText += r[0].transcript
        else interim += r[0].transcript
      }
      onInterim((finalText + ' ' + interim).trim())
    }
    rec.onerror = (e) => {
      cleanup()
      if (e.error === 'no-speech' || e.error === 'aborted') resolve('')
      else reject(new Error(
        e.error === 'not-allowed' ? 'Microphone permission was denied. Allow it in the address bar (🔒 → Microphone).'
        : e.error === 'audio-capture' ? 'No microphone could be opened. Check System Settings → Privacy → Microphone for your browser.'
        : e.error === 'network' ? 'Speech recognition needs an internet connection.'
        : `Speech recognition error: ${e.error}`))
    }
    rec.onend = () => {
      cleanup()
      resolve(finalText.trim())
    }
  })
  try {
    rec.start()
  } catch {
    /* already started */
  }
  return { handle: { stop: () => rec.stop(), abort: () => rec.abort() }, result }
}

/**
 * Wake word: continuous recognition that calls onWake when it hears the
 * assistant's name (e.g. "Hey Jarvis …"); the text after the name is passed along.
 */
export function wakeWord(lang: string, name: string, onWake: (rest: string) => void): () => void {
  const rec = makeRecognition()
  if (!rec) return () => {}
  let alive = true
  rec.lang = lang
  rec.continuous = true
  rec.interimResults = false
  const re = new RegExp(`\\b(?:hey|okay|ok|hi)?\\s*${name.replace(/[^a-z]/gi, '')}\\b[,.!?]?\\s*(.*)$`, 'i')
  rec.onresult = (e) => {
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const said = e.results[i][0].transcript
      // No name = open mode: every sentence counts.
      const m = name ? said.match(re) : [said, said]
      if (m && e.results[i].isFinal) {
        alive = false
        rec.abort()
        onWake(m[1].trim())
      }
    }
  }
  rec.onerror = () => {}
  rec.onend = () => {
    if (alive) setTimeout(() => alive && tryStart(), 300)
  }
  const tryStart = () => {
    try {
      rec.start()
    } catch {
      /* ignore */
    }
  }
  tryStart()
  return () => {
    alive = false
    rec.abort()
  }
}
