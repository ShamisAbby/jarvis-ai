import { useEffect, useRef } from 'react'
import { meter } from '../lib/meter'
import { useStore } from '../lib/store'

type Layer = HTMLCanvasElement

/**
 * The animated reactor core (Canvas 2D).
 *
 * Performance: every ring with a glow is drawn ONCE into an offscreen canvas
 * (re-drawn only when the size or accent colour changes). Each frame then just
 * rotates and stamps those images, and draws the reactive bars as a single path.
 * Glow (shadowBlur) per stroke per frame is what made the first version stutter.
 */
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
    let layersKey = ''
    let L: Record<'segs' | 'sweepA', Layer> = {} as Record<'segs' | 'sweepA', Layer>
    const bars = new Float32Array(72)
    let last = performance.now()
    let t = 0

    const col = (a: number, l = 58) => `hsla(${hue}, 100%, ${l}%, ${a})`

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      const r = canvas.getBoundingClientRect()
      w = r.width
      h = r.height
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      layersKey = ''
    }
    const ro = new ResizeObserver(resize)
    ro.observe(canvas)
    resize()
    const readHue = () => {
      const v = Number(getComputedStyle(document.documentElement).getPropertyValue('--hue')) || 190
      if (v !== hue) {
        hue = v
        layersKey = ''
      }
    }
    readHue()
    const hueTimer = setInterval(readHue, 1000)

    /** Offscreen layer of radius R, drawn once with glow. */
    const layer = (R: number, draw: (c: CanvasRenderingContext2D) => void): Layer => {
      const pad = 12
      const size = Math.ceil((R * 2 + pad * 2) * dpr)
      const c = document.createElement('canvas')
      c.width = c.height = size
      const x = c.getContext('2d')!
      x.setTransform(dpr, 0, 0, dpr, size / 2, size / 2)
      x.shadowColor = col(0.9)
      x.shadowBlur = 8
      x.lineCap = 'butt'
      draw(x)
      return c
    }
    const arc = (x: CanvasRenderingContext2D, r: number, a0: number, a1: number, width: number, color: string) => {
      x.beginPath()
      x.arc(0, 0, r, a0, a1)
      x.lineWidth = width
      x.strokeStyle = color
      x.stroke()
    }
    const buildLayers = (R: number) => {
      // Only the glowing arcs are pre-rendered; each layer is just big enough for its ring.
      L = {
        segs: layer(R * 0.91, (x) => {
          for (let i = 0; i < 6; i++) {
            const a0 = (i / 6) * Math.PI * 2 + 0.08
            arc(x, R * 0.885, a0, a0 + (i % 2 ? 0.55 : 0.75), R * 0.035, col(1, 60))
          }
        }),
        sweepA: layer(R * 0.63, (x) => {
          arc(x, R * 0.61, 0, Math.PI * 0.45, R * 0.02, col(0.95, 70))
          arc(x, R * 0.61, Math.PI, Math.PI * 1.3, R * 0.02, col(0.8, 70))
        }),
      }
    }
    /** Thin rings are cheaper as one vector path per frame than as big images. */
    const tickPath = (n: number, every: number, rLong: number, rShort: number, rOut: number, angle: number, cLong: string, cShort: string, lwLong: number) => {
      g.save()
      g.rotate(angle)
      g.beginPath()
      for (let i = 0; i < n; i++) {
        if (i % every === 0) continue
        const a = (i / n) * Math.PI * 2
        g.moveTo(Math.cos(a) * rShort, Math.sin(a) * rShort)
        g.lineTo(Math.cos(a) * rOut, Math.sin(a) * rOut)
      }
      g.strokeStyle = cShort
      g.lineWidth = 1
      g.stroke()
      g.beginPath()
      for (let i = 0; i < n; i += every) {
        const a = (i / n) * Math.PI * 2
        g.moveTo(Math.cos(a) * rLong, Math.sin(a) * rLong)
        g.lineTo(Math.cos(a) * rOut, Math.sin(a) * rOut)
      }
      g.strokeStyle = cLong
      g.lineWidth = lwLong
      g.stroke()
      g.restore()
    }
    const ring = (r: number, a0: number, a1: number, width: number, color: string, angle = 0, dash?: number[]) => {
      g.save()
      g.rotate(angle)
      if (dash) g.setLineDash(dash)
      g.beginPath()
      g.arc(0, 0, r, a0, a1)
      g.lineWidth = width
      g.strokeStyle = color
      g.stroke()
      g.restore()
    }

    const stamp = (img: Layer, angle: number, alpha = 1) => {
      const s = img.width / dpr
      g.save()
      g.globalAlpha = Math.min(1, alpha)
      g.rotate(angle)
      g.drawImage(img, -s / 2, -s / 2, s, s)
      g.restore()
    }

    const draw = (now: number) => {
      raf = requestAnimationFrame(draw)
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const { voice } = useStore.getState()
      const speedMul = voice === 'thinking' ? 3.2 : voice === 'listening' ? 1.6 : 1
      t += dt * speedMul // speed changes ease in instead of jumping
      smooth += (meter.level - smooth) * Math.min(1, dt * 14)
      const energy = voice === 'idle' ? 0.12 + Math.sin(now / 700) * 0.04 : Math.max(0.2, smooth)

      const R = Math.min(w, h) * 0.47
      if (R <= 0) return
      const key = `${Math.round(R)}|${hue}|${dpr}`
      if (key !== layersKey) {
        buildLayers(R)
        layersKey = key
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, w, h)
      g.translate(w / 2, h / 2)

      tickPath(240, 10, R * 0.955, R * 0.97, R, t * 0.02, col(0.9), col(0.45), 1.6)
      stamp(L.segs, -t * 0.12, 0.55 + energy * 0.45)
      ring(R * 0.82, 0, Math.PI * 2, R * 0.012, col(0.6), t * 0.25, [R * 0.02, R * 0.03])

      // reactive bars: one path, one stroke
      g.save()
      g.rotate(-now / 20000)
      g.beginPath()
      const tb = now / 1000
      for (let i = 0; i < bars.length; i++) {
        const target = energy * (0.35 + 0.65 * Math.abs(Math.sin(i * 0.7 + tb * (2 + energy * 6)) * Math.cos(i * 0.23 - tb * 1.3)))
        bars[i] += (target - bars[i]) * Math.min(1, dt * 18)
        const a = (i / bars.length) * Math.PI * 2
        const r0 = R * 0.66
        const r1 = r0 + R * (0.03 + bars[i] * 0.11)
        g.moveTo(Math.cos(a) * r0, Math.sin(a) * r0)
        g.lineTo(Math.cos(a) * r1, Math.sin(a) * r1)
      }
      g.strokeStyle = col(0.45 + energy * 0.5, 62)
      g.lineWidth = Math.max(1.5, R * 0.018)
      g.stroke()
      g.restore()

      stamp(L.sweepA, t * 0.6)
      ring(R * 0.56, Math.PI * 0.2, Math.PI * 0.9, R * 0.008, col(0.7), -t * 0.4)
      ring(R * 0.56, Math.PI * 1.3, Math.PI * 1.75, R * 0.008, col(0.7), -t * 0.4)
      tickPath(120, 5, R * 0.5, R * 0.5, R * 0.525, t * 0.08, col(0.8), col(0.35), 1)
      // pulsing inner ring
      ring(R * (0.45 + energy * 0.012), 0, Math.PI * 2, R * 0.012, col(0.5 + energy * 0.5, 66))
    }

    const onVis = () => {
      cancelAnimationFrame(raf)
      if (!document.hidden) {
        last = performance.now()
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

  return (
    <>
      <div className="core-halo" aria-hidden="true" />
      <canvas ref={ref} aria-hidden="true" />
    </>
  )
}
