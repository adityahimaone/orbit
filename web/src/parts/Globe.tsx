import { useEffect, useRef } from 'react'
import { status, type Node } from '../format'
import land from '../land.json'

// Tailscale does not report a location. Nodes not listed here are not plotted.
const PLACES: Record<string, [lat: number, lon: number]> = {
  'vps-sg': [1.35, 103.8], tokyo: [35.7, 139.7], germany: [50.1, 8.7],
  'us-sandbox': [39, -77], macbook: [-6.2, 106.8], windows: [-6.2, 106.8],
}

const vec = (lat: number, lon: number) => {
  const a = (lat * Math.PI) / 180, o = (lon * Math.PI) / 180
  return [Math.cos(a) * Math.sin(o), Math.sin(a), Math.cos(a) * Math.cos(o)]
}
const dots: number[][] = []
for (let i = 0; i < land.length; i += 2) dots.push(vec(land[i + 1], land[i]))

export default function Globe({ nodes, stale }: { nodes: Node[]; stale: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current!
    const draw = () => {
      const w = canvas.clientWidth, h = canvas.clientHeight, q = Math.min(2, devicePixelRatio)
      if (w < 40 || h < 40) return // not laid out yet
      canvas.width = w * q
      canvas.height = h * q
      const g = canvas.getContext('2d')!
      g.scale(q, q)
      const css = getComputedStyle(canvas), color = (n: string) => css.getPropertyValue(`--${n}`).trim()
      const R = Math.min(w, h) / 2 - 8, lo = (78 * Math.PI) / 180, la = (14 * Math.PI) / 180
      const project = ([x, y, z]: number[]) => {
        const x1 = x * Math.cos(lo) - z * Math.sin(lo), z1 = z * Math.cos(lo) + x * Math.sin(lo)
        return [w / 2 + x1 * R, h / 2 - (y * Math.cos(la) - z1 * Math.sin(la)) * R, z1 * Math.cos(la) + y * Math.sin(la)]
      }
      g.strokeStyle = color('line')
      g.beginPath(); g.arc(w / 2, h / 2, R, 0, 7); g.stroke()
      g.fillStyle = color('land')
      for (const d of dots) {
        const [x, y, z] = project(d)
        if (z < 0) continue
        g.globalAlpha = 0.25 + 0.75 * z
        g.fillRect(x - 1, y - 1, 1.2 + z, 1.2 + z)
      }
      g.globalAlpha = 1
      for (const n of nodes) {
        const at = PLACES[n.name.toLowerCase()]
        if (!at) continue
        const [x, y, z] = project(vec(...at))
        if (z < 0) continue
        const s = stale ? 'unknown' : status(n)
        g.fillStyle = g.strokeStyle = color(s === 'danger' ? 'dng' : s === 'ok' ? 'ok' : 'ink2')
        g.lineWidth = 2
        g.beginPath()
        if (s === 'danger') {
          g.moveTo(x, y - 9); g.lineTo(x + 9, y); g.lineTo(x, y + 9); g.lineTo(x - 9, y); g.closePath(); g.fill()
        } else {
          g.arc(x, y, 6, 0, 7)
          if (s === 'ok') g.fill()
          else { g.setLineDash([2, 3]); g.stroke(); g.setLineDash([]) }
        }
      }
    }
    const resize = new ResizeObserver(draw)
    resize.observe(canvas)
    const theme = new MutationObserver(draw)
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-th'] })
    draw()
    return () => { resize.disconnect(); theme.disconnect() }
  }, [nodes, stale])

  return <canvas ref={ref} role="img" aria-label="Peta lokasi perangkat. Status yang sama ada di daftar perangkat." />
}
