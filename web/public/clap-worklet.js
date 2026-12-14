/**
 * Clap detector, running on the audio thread so it keeps working when the
 * Jarvis window is in the background. Adapted from the Jarvis 02 clap.ts.
 *
 * A clap is not loud, it is SHARP: silence just before, a near-instant rise,
 * and a collapse within ~130 ms. Speech, music, doors and coughs fail at least
 * one of those tests. Each confirmed clap is posted to the page, which decides
 * whether two of them make a double clap.
 */
const PEAK_OVER_FLOOR = 7
const MIN_PEAK = 0.05
const QUIET_BEFORE = 0.18
const LOOKBACK_S = 0.012
const DECAY_TO = 0.35
const DECAY_S = 0.13
const GIVE_UP_S = 0.26
const COOLDOWN_S = 0.12
/** Claps are broadband noise; beeps, whistles and notes are tones. Zero-crossing rate tells them apart. */
const MIN_ZCR = 0.2

class ClapProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.history = []
    this.historyLen = Math.ceil((LOOKBACK_S * sampleRate) / 128) + 2
    this.floor = 0.01
    this.candidate = null
    this.lastClap = -1
    this.sensitivity = 1
    this.port.onmessage = (e) => {
      if (typeof e.data?.sensitivity === 'number') this.sensitivity = e.data.sensitivity
    }
  }

  process(inputs) {
    const ch = inputs[0] && inputs[0][0]
    if (!ch) return true
    let sum = 0
    for (let i = 0; i < ch.length; i++) sum += ch[i] * ch[i]
    const level = Math.sqrt(sum / ch.length)
    let zc = 0
    for (let i = 1; i < ch.length; i++) if ((ch[i - 1] >= 0) !== (ch[i] >= 0)) zc++
    const zcr = zc / ch.length
    const now = currentTime
    this.history.push(level)
    if (this.history.length > this.historyLen) this.history.shift()

    if (!this.candidate && level < this.floor * 3) {
      this.floor += (level - this.floor) * 0.02
      if (this.floor < 0.002) this.floor = 0.002
    }

    if (this.candidate) {
      const c = this.candidate
      if (level < c.peak * DECAY_TO && now - c.at < DECAY_S) {
        this.candidate = null
        if (c.zcr / c.n < MIN_ZCR) return true // a tone (beep, whistle), not a clap
        this.lastClap = now
        this.port.postMessage({ type: 'clap', at: now, peak: c.peak })
      } else if (now - c.at > GIVE_UP_S) {
        this.candidate = null
      } else {
        if (level > c.peak) c.peak = level
        c.zcr += zcr
        c.n++
      }
      return true
    }

    if (now - this.lastClap < COOLDOWN_S) return true
    const minPeak = MIN_PEAK / this.sensitivity
    if (level < minPeak || level < (this.floor * PEAK_OVER_FLOOR) / this.sensitivity) return true
    const before = this.history[0]
    if (before === undefined || before > level * QUIET_BEFORE) return true
    this.candidate = { at: now, peak: level, zcr, n: 1 }
    return true
  }
}

registerProcessor('clap-detector', ClapProcessor)
