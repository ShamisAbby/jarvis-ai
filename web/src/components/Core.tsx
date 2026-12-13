import { useEffect, useRef } from 'react'
import { useStore } from '../lib/store'

/** The animated reactor core in the middle of the HUD (Canvas 2D, no WebGL needed). */
export function Core() {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current!
    const g = canvas.getContext('2d')!
    let raf = 0
    let w = 0
    let h = 0
    let dpr = 1
    let hue = 190
    let smooth = 0
    let t0 = performance.now()
    const bars = new Float32Array(96)

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      const r = canvas.getBoundingClientRect()
      w = r.width
      h = r.height
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
    }
    const ro = new ResizeObserver(resize)
    ro.observe(canvas)
    resize()
    const readHue = () => {
      hue = Number(getComputedStyle(document.documentElement).getPropertyValue('--hue')) || 190
    }
    readHue()
    const hueTimer = setInterval(readHue, 1000)

    const col = (a: number, l = 58) => `hsla(${hue}, 100%, ${l}%, ${a})`

    const arc = (r: number, a0: number, a1: number, width: number, color: string) => {
      g.beginPath()
      g.arc(0, 0, r, a0, a1)
      g.lineWidth = width
      g.strokeStyle = color
      g.stroke()
    }

    const draw = (now: number) => {
      const t = (now - t0) / 1000
      const { voice, level } = useStore.getState()
      smooth += (level - smooth) * 0.25
      const speedMul = voice === 'thinking' ? 3.2 : voice === 'listening' ? 1.6 : 1
      const energy = voice === 'idle' ? 0.12 + Math.sin(t * 1.4) * 0.04 : Math.max(0.2, smooth)

      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, w, h)
      const R = Math.min(w, h) * 0.47
      g.translate(w / 2, h / 2)
      g.lineCap = 'butt'

      // soft halo
      const halo = g.createRadialGradient(0, 0, R * 0.2, 0, 0, R * 1.05)
      halo.addColorStop(0, col(0.10 + energy * 0.12))
      halo.addColorStop(0.55, col(0.04))
      halo.addColorStop(1, 'transparent')
      g.fillStyle = halo
      g.beginPath()
      g.arc(0, 0, R * 1.05, 0, Math.PI * 2)
      g.fill()

      g.shadowColor = col(0.9)
      g.shadowBlur = 10

      // 1. outer tick ring
      g.save()
      g.rotate(t * 0.02 * speedMul)
      for (let i = 0; i < 240; i++) {
        const a = (i / 240) * Math.PI * 2
        const long = i % 10 === 0
        const r0 = R * (long ? 0.955 : 0.97)
        g.strokeStyle = col(long ? 0.9 : 0.45)
        g.lineWidth = long ? 1.6 : 1
        g.beginPath()
        g.moveTo(Math.cos(a) * r0, Math.sin(a) * r0)
        g.lineTo(Math.cos(a) * R, Math.sin(a) * R)
        g.stroke()
      }
      g.restore()

      // 2. thick segmented arcs
      g.save()
      g.rotate(-t * 0.12 * speedMul)
      for (let i = 0; i < 6; i++) {
        const a0 = (i / 6) * Math.PI * 2 + 0.08
        const len = i % 2 ? 0.55 : 0.75
        arc(R * 0.885, a0, a0 + len, R * 0.035, col(0.55 + energy * 0.45, 60))
      }
      g.restore()

      // 3. dashed ring
      g.save()
      g.rotate(t * 0.25 * speedMul)
      g.setLineDash([R * 0.02, R * 0.03])
      arc(R * 0.82, 0, Math.PI * 2, R * 0.012, col(0.6))
      g.setLineDash([])
      g.restore()

      // 4. reactive spectrum bars
      g.save()
      g.rotate(-t * 0.05)
      for (let i = 0; i < bars.length; i++) {
        const target = energy * (0.35 + 0.65 * Math.abs(Math.sin(i * 0.7 + t * (2 + energy * 6)) * Math.cos(i * 0.23 - t * 1.3)))
        bars[i] += (target - bars[i]) * 0.3
        const a = (i / bars.length) * Math.PI * 2
        const r0 = R * 0.66
        const r1 = r0 + R * (0.03 + bars[i] * 0.11)
        g.strokeStyle = col(0.35 + bars[i] * 0.65, 62)
        g.lineWidth = Math.max(1.5, R * 0.016)
        g.beginPath()
        g.moveTo(Math.cos(a) * r0, Math.sin(a) * r0)
        g.lineTo(Math.cos(a) * r1, Math.sin(a) * r1)
        g.stroke()
      }
      g.restore()

      // 5. bright partial arcs (the "scanner" sweeps)
      g.save()
      g.rotate(t * 0.6 * speedMul)
      arc(R * 0.61, 0, Math.PI * 0.45, R * 0.02, col(0.95, 70))
      arc(R * 0.61, Math.PI, Math.PI * 1.3, R * 0.02, col(0.8, 70))
      g.restore()
      g.save()
      g.rotate(-t * 0.4 * speedMul)
      arc(R * 0.56, Math.PI * 0.2, Math.PI * 0.9, R * 0.008, col(0.7))
      arc(R * 0.56, Math.PI * 1.3, Math.PI * 1.75, R * 0.008, col(0.7))
      g.restore()

      // 6. fine inner tick ring
      g.save()
      g.rotate(t * 0.08 * speedMul)
      for (let i = 0; i < 120; i++) {
        const a = (i / 120) * Math.PI * 2
        g.strokeStyle = col(i % 5 === 0 ? 0.8 : 0.35)
        g.lineWidth = 1
        g.beginPath()
        g.moveTo(Math.cos(a) * R * 0.5, Math.sin(a) * R * 0.5)
        g.lineTo(Math.cos(a) * R * 0.525, Math.sin(a) * R * 0.525)
        g.stroke()
      }
      g.restore()

      // 7. inner glowing ring (pulses with voice)
      arc(R * (0.45 + energy * 0.012), 0, Math.PI * 2, R * 0.012, col(0.5 + energy * 0.5, 66))
      g.shadowBlur = 0
      const inner = g.createRadialGradient(0, 0, 0, 0, 0, R * 0.45)
      inner.addColorStop(0, 'rgba(0, 20, 30, 0.85)')
      inner.addColorStop(1, 'rgba(0, 10, 16, 0.55)')
      g.fillStyle = inner
      g.beginPath()
      g.arc(0, 0, R * 0.44, 0, Math.PI * 2)
      g.fill()

      raf = requestAnimationFrame(draw)
    }

    const onVis = () => {
      cancelAnimationFrame(raf)
      if (!document.hidden) {
        t0 = performance.now() - 1000
        raf = requestAnimationFrame(draw)
      }
    }
    document.addEventListener('visibilitychange', onVis)
    raf = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(raf)
      clearInterval(hueTimer)
      ro.disconnect()
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [])

  return <canvas ref={ref} aria-hidden="true" />
}
