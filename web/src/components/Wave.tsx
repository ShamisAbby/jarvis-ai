import { useEffect, useRef } from 'react'
import { useStore } from '../lib/store'

/** Audio waveform strip: follows the live voice level (mic or Jarvis' voice). */
export function Wave({ height = 56 }: { height?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current!
    const g = c.getContext('2d')!
    let raf = 0
    const hist = new Float32Array(90)
    let smooth = 0
    const draw = (now: number) => {
      const dpr = Math.min(devicePixelRatio || 1, 2)
      const w = c.clientWidth
      const h = c.clientHeight
      if (c.width !== Math.round(w * dpr)) {
        c.width = Math.round(w * dpr)
        c.height = Math.round(h * dpr)
      }
      const { level, voice } = useStore.getState()
      const hue = getComputedStyle(document.documentElement).getPropertyValue('--hue') || '190'
      smooth += (level - smooth) * 0.35
      const base = voice === 'idle' ? 0.04 : voice === 'thinking' ? 0.12 : 0
      hist.copyWithin(0, 1)
      hist[hist.length - 1] = Math.min(1, smooth + base * (0.5 + Math.random()))
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, w, h)
      g.strokeStyle = `hsla(${hue}, 100%, 60%, 0.35)`
      g.lineWidth = 1
      g.beginPath()
      g.moveTo(0, h / 2)
      g.lineTo(w, h / 2)
      g.stroke()
      g.shadowColor = `hsl(${hue}, 100%, 60%)`
      g.shadowBlur = 6
      g.strokeStyle = `hsl(${hue}, 100%, 62%)`
      g.lineWidth = 1.6
      const step = w / hist.length
      for (let i = 0; i < hist.length; i++) {
        const v = hist[i] * (0.55 + 0.45 * Math.sin(i * 1.7 + now / 90))
        const amp = Math.max(1, v * h * 0.48 * (1 - Math.abs(i - hist.length / 2) / hist.length))
        const x = i * step + step / 2
        g.beginPath()
        g.moveTo(x, h / 2 - amp)
        g.lineTo(x, h / 2 + amp)
        g.stroke()
      }
      g.shadowBlur = 0
      raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [])
  return <canvas ref={ref} className="wave" style={{ height }} aria-hidden="true" />
}
