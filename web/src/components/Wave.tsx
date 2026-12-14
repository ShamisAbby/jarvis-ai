import { useEffect, useRef } from 'react'
import { meter } from '../lib/meter'
import { useStore } from '../lib/store'

/** Audio waveform strip: follows the live voice level (mic or Jarvis' voice). */
export function Wave({ height = 56 }: { height?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current!
    const g = c.getContext('2d')!
    let raf = 0
    const N = 90
    const hist = new Float32Array(N)
    let smooth = 0
    let hue = '190'
    let acc = 0
    let last = performance.now()
    const readHue = () => { hue = getComputedStyle(document.documentElement).getPropertyValue('--hue').trim() || '190' }
    readHue()
    const hueTimer = setInterval(readHue, 1000)
    const ro = new ResizeObserver(() => {
      const dpr = Math.min(devicePixelRatio || 1, 2)
      c.width = Math.round(c.clientWidth * dpr)
      c.height = Math.round(c.clientHeight * dpr)
    })
    ro.observe(c)
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw)
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const w = c.clientWidth
      const h = c.clientHeight
      const dpr = c.width / Math.max(1, w)
      const { voice } = useStore.getState()
      smooth += (meter.level - smooth) * Math.min(1, dt * 20)
      const base = voice === 'idle' ? 0.04 : voice === 'thinking' ? 0.12 : 0
      // scroll at a fixed 60 samples/second, whatever the screen's refresh rate
      acc += dt * 60
      while (acc >= 1) {
        acc -= 1
        hist.copyWithin(0, 1)
        hist[N - 1] = Math.min(1, smooth + base * (0.5 + Math.random()))
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, w, h)
      g.strokeStyle = `hsla(${hue}, 100%, 60%, 0.35)`
      g.lineWidth = 1
      g.beginPath()
      g.moveTo(0, h / 2)
      g.lineTo(w, h / 2)
      g.stroke()
      const step = w / N
      g.beginPath()
      for (let i = 0; i < N; i++) {
        const v = hist[i] * (0.55 + 0.45 * Math.sin(i * 1.7 + now / 90))
        const amp = Math.max(1, v * h * 0.48 * (1 - Math.abs(i - N / 2) / N))
        const x = i * step + step / 2
        g.moveTo(x, h / 2 - amp)
        g.lineTo(x, h / 2 + amp)
      }
      g.strokeStyle = `hsl(${hue}, 100%, 62%)`
      g.lineWidth = 1.6
      g.shadowColor = `hsl(${hue}, 100%, 60%)`
      g.shadowBlur = 6
      g.stroke()
      g.shadowBlur = 0
    }
    raf = requestAnimationFrame(draw)
    return () => { cancelAnimationFrame(raf); clearInterval(hueTimer); ro.disconnect() }
  }, [])
  return <canvas ref={ref} className="wave" style={{ height }} aria-hidden="true" />
}
