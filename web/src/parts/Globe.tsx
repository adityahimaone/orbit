import { useContext, useEffect, useRef, useState } from 'react'
import { pct, status, type Node } from '../format'
import { t } from '../i18n'
import land from '../land.json'
import { Dot, Segmented } from '../ui/kit'
import { Button } from '../ui/button'
import { Look } from '../ui/plot'
import { Scroll } from '../ui/scroll'

const vec = (lat: number, lon: number) => {
  const a = (lat * Math.PI) / 180, o = (lon * Math.PI) / 180
  return [Math.cos(a) * Math.sin(o), Math.sin(a), Math.cos(a) * Math.cos(o)]
}
const dots: number[][] = []
for (let i = 0; i < land.length; i += 2) dots.push(vec(land[i + 1], land[i]))

type Metric = 'disk' | 'mem' | 'status'
const HOME = [95, 14]

/** Empty when there is nothing to show: a device without a reading gets its name only, not a dash. */
const value = (n: Node, m: Metric) => {
  if (m === 'status') return n.online === null ? '' : n.online ? t('globe.online') : t('globe.down')
  const v = m === 'disk' ? n.disk_pct : n.mem_pct
  return v === null ? '' : pct(v)
}

export default function Globe({ nodes, stale, limit }: { nodes: Node[]; stale: boolean; limit: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [metric, setMetric] = useState<Metric>('disk')
  const [picked, setPicked] = useState('')
  const { off = [] } = useContext(Look)
  const values = !stale && !off.includes('value')
  const view = useRef({ target: HOME.slice(), now: HOME.slice(), dirty: true })
  const data = useRef({ nodes, stale, limit, metric, picked, values })
  data.current = { nodes, stale, limit, metric, picked, values }
  view.current.dirty = true

  useEffect(() => {
    const canvas = ref.current!
    const still = matchMedia('(prefers-reduced-motion: reduce)')
    let frame = 0
    const draw = (time: number) => {
      frame = requestAnimationFrame(draw)
      const v = view.current
      const { nodes, stale, limit, metric, picked, values } = data.current
      const moving = !still.matches && !stale
      const turning = Math.abs(v.target[0] - v.now[0]) + Math.abs(v.target[1] - v.now[1]) > 0.1
      if (document.hidden || (!moving && !turning && !v.dirty)) return
      const w = canvas.clientWidth, h = canvas.clientHeight, q = Math.min(2, devicePixelRatio)
      if (w < 40 || h < 40) return // not laid out yet
      v.dirty = false
      if (canvas.width !== Math.round(w * q) || canvas.height !== Math.round(h * q)) {
        canvas.width = Math.round(w * q)
        canvas.height = Math.round(h * q)
      }
      for (const k of [0, 1]) v.now[k] += (v.target[k] - v.now[k]) * (still.matches ? 1 : 0.08)
      const g = canvas.getContext('2d')!
      g.setTransform(q, 0, 0, q, 0, 0)
      g.clearRect(0, 0, w, h)
      const css = getComputedStyle(canvas), color = (n: string) => css.getPropertyValue(`--${n}`).trim()
      const R = Math.min(w * 0.46, h * 0.46), cx = w / 2, cy = h / 2
      const lo = (v.now[0] * Math.PI) / 180, la = (v.now[1] * Math.PI) / 180
      const project = ([x, y, z]: number[], lift = 1) => {
        const x1 = x * Math.cos(lo) - z * Math.sin(lo), z1 = z * Math.cos(lo) + x * Math.sin(lo)
        return [cx + x1 * R * lift, cy - (y * Math.cos(la) - z1 * Math.sin(la)) * R * lift, z1 * Math.cos(la) + y * Math.sin(la)]
      }
      g.strokeStyle = color('line')
      g.lineWidth = 1
      g.beginPath(); g.arc(cx, cy, R, 0, 7); g.stroke()
      g.fillStyle = color('land')
      for (const d of dots) {
        const [x, y, z] = project(d)
        if (z < 0.02) continue
        const s = (R / 210) * (0.75 + 1.25 * z)
        g.globalAlpha = 0.25 + 0.75 * z
        g.fillRect(x - s, y - s, s * 2, s * 2)
      }
      g.globalAlpha = 1

      const placed = nodes.filter((n) => n.lat !== null && n.lon !== null)
      const hub = placed.find((n) => n.self) ?? placed[0]
      placed.forEach((n, i) => {
        if (!hub || n === hub || n.online === false) return
        const a = vec(n.lat!, n.lon!), b = vec(hub.lat!, hub.lon!)
        const om = Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))
        if (om < 0.02) return
        const points = Array.from({ length: 41 }, (_, k) => {
          const f = k / 40, x = Math.sin((1 - f) * om) / Math.sin(om), y = Math.sin(f * om) / Math.sin(om)
          return project([a[0] * x + b[0] * y, a[1] * x + b[1] * y, a[2] * x + b[2] * y], 1 + (0.64 * om / Math.PI) * Math.sin(f * Math.PI))
        })
        const unknown = stale || n.online === null
        g.strokeStyle = color(unknown ? 'ink2' : 'act2')
        g.globalAlpha = 0.7
        g.lineWidth = 1.4
        g.setLineDash(unknown ? [2, 5] : [])
        g.beginPath()
        let pen = false
        for (const p of points) {
          if (p[2] < -0.05) { pen = false; continue }
          if (pen) g.lineTo(p[0], p[1])
          else g.moveTo(p[0], p[1])
          pen = true
        }
        g.stroke()
        g.setLineDash([])
        g.globalAlpha = 1
        // A travelling dot means data is arriving now.
        if (!unknown && !still.matches) {
          const p = points[Math.floor(((time / 2100 + i * 0.37) % 1) * 40)]
          if (p[2] > 0) { g.fillStyle = color('ink'); g.beginPath(); g.arc(p[0], p[1], 2.4, 0, 7); g.fill() }
        }
      })

      const used: [number, number, number, number][] = []
      const order = [...placed].sort((a, b) => Number(b.name === picked) - Number(a.name === picked) || Number(status(b, limit) === 'danger') - Number(status(a, limit) === 'danger'))
      for (const n of order) {
        const [x, y, z] = project(vec(n.lat!, n.lon!))
        if (z < 0.05) continue
        const s = stale ? 'unknown' : status(n, limit)
        const load = metric === 'disk' ? n.disk_pct : metric === 'mem' ? n.mem_pct : null
        const r = 5 + ((load ?? 0) / 100) * 6
        g.fillStyle = color('bg'); g.beginPath(); g.arc(x, y, r + 3, 0, 7); g.fill()
        g.fillStyle = g.strokeStyle = color(s === 'danger' ? 'dng' : s === 'ok' ? 'ok' : 'ink2')
        g.lineWidth = 2
        g.beginPath()
        if (s === 'danger') {
          g.moveTo(x, y - r - 2); g.lineTo(x + r + 2, y); g.lineTo(x, y + r + 2); g.lineTo(x - r - 2, y); g.closePath(); g.fill()
        } else {
          g.arc(x, y, r, 0, 7)
          if (s === 'ok') g.fill()
          else { g.setLineDash([2, 3]); g.stroke(); g.setLineDash([]) }
        }
        if (n.name === picked) { g.strokeStyle = color('ink'); g.beginPath(); g.arc(x, y, r + 7, 0, 7); g.stroke() }

        const text = [n.name, values && value(n, metric)].filter(Boolean).join('  ')
        g.font = "600 12px 'Inter Tight', sans-serif"
        const bw = g.measureText(text).width + 18, bh = 24
        const bx = Math.max(4, Math.min(w - bw - 4, x + 12))
        // Labels of nearby devices stack instead of covering each other.
        let by = y - 26
        while (used.some(([ux, uy, uw, uh]) => bx < ux + uw && ux < bx + bw && by < uy + uh + 3 && uy < by + bh + 3)) by += bh + 4
        used.push([bx, by, bw, bh])
        g.fillStyle = color('s1'); g.strokeStyle = color(n.name === picked ? 'ink' : 'line'); g.lineWidth = 1
        g.beginPath(); g.roundRect(bx, by, bw, bh, 8); g.fill(); g.stroke()
        g.fillStyle = color(s === 'danger' ? 'dng' : 'ink'); g.textBaseline = 'middle'
        g.fillText(text, bx + 9, by + bh / 2 + 0.5)
      }
    }
    const touch = () => { view.current.dirty = true }
    const resize = new ResizeObserver(touch)
    resize.observe(canvas)
    const themes = new MutationObserver(touch)
    themes.observe(document.documentElement, { attributes: true, attributeFilter: ['data-th'] })
    frame = requestAnimationFrame(draw)
    return () => { cancelAnimationFrame(frame); resize.disconnect(); themes.disconnect() }
  }, [])

  const spin = (e: React.PointerEvent) => {
    const x = e.clientX, y = e.clientY, from = view.current.target.slice(), el = e.currentTarget as HTMLElement
    el.setPointerCapture(e.pointerId)
    const move = (m: PointerEvent) => {
      view.current.target = [from[0] - (m.clientX - x) * 0.35, Math.max(-55, Math.min(70, from[1] + (m.clientY - y) * 0.3))]
    }
    const end = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', end); el.removeEventListener('pointercancel', end) }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', end)
    el.addEventListener('pointercancel', end)
  }

  const pick = (n: Node) => {
    const same = picked === n.name
    setPicked(same ? '' : n.name)
    view.current.target = same || n.lat === null ? HOME.slice() : [n.lon!, Math.max(-10, Math.min(45, n.lat + 8))]
  }

  return (
    <div className="mapbody">
      <Segmented label={t('globe.metric')} value={metric} onChange={setMetric} options={[['disk', t('globe.disk')], ['mem', t('globe.memory')], ['status', t('globe.status')]]} />
      <canvas ref={ref} onPointerDown={spin} role="img" aria-label={t('globe.canvas')} />
      {!!nodes.length && !nodes.some((n) => n.lat !== null) && <p className="m empty">{t('globe.noPlace')}</p>}
      {!off.includes('devices') && (
        <Scroll label={t('globe.label')} axis="horizontal"><div className="chips">
          {nodes.map((n) => (
            <Button key={n.name} type="button" aria-pressed={picked === n.name} onClick={() => pick(n)}>
              <span className="status"><Dot s={stale ? 'unknown' : status(n, limit)} />{n.name}</span>
              {values && value(n, metric) && <strong>{value(n, metric)}</strong>}
            </Button>
          ))}
        </div></Scroll>
      )}
    </div>
  )
}
