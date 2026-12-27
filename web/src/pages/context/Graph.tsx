import { useEffect, useMemo, useRef, useState } from 'react'
import { t } from '../../i18n'
import { Button } from '../../ui/button'
import { layout, type VaultMap } from '../../vaultMap'

type View = { x: number; y: number; k: number }

/** Dots and lines on a plain canvas. The list beside it is the way in for keyboard and screen reader. */
export function Graph({ map, nodes, links, current, onOpen, label }: { map: VaultMap; nodes: number[]; links: [number, number][]; current?: number; onOpen: (note: number) => void; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const at = useMemo(() => layout(nodes, links), [nodes, links])
  const [view, setView] = useState<View | null>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null)

  useEffect(() => {
    const el = canvas.current!
    const watch = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  // Until the owner moves it, the picture fits the box.
  const shown = useMemo<View>(() => {
    if (view) return view
    let wx = 40, wy = 40
    for (const p of at.values()) { wx = Math.max(wx, Math.abs(p.x)); wy = Math.max(wy, Math.abs(p.y)) }
    return { x: 0, y: 0, k: Math.min(1.6, (size.w / 2 - 40) / wx, (size.h / 2 - 32) / wy) || 1 }
  }, [view, at, size])

  const place = (note: number) => { const p = at.get(note)!; return [size.w / 2 + shown.x + p.x * shown.k, size.h / 2 + shown.y + p.y * shown.k] as const }

  useEffect(() => {
    const el = canvas.current!, c = el.getContext('2d')!, dpr = devicePixelRatio || 1, css = getComputedStyle(el)
    el.width = size.w * dpr; el.height = size.h * dpr
    c.scale(dpr, dpr)
    c.strokeStyle = css.getPropertyValue('--line2')
    c.beginPath()
    for (const [a, b] of links) if (at.has(a) && at.has(b)) { c.moveTo(...place(a)); c.lineTo(...place(b)) }
    c.stroke()
    const colors = new Map(map.taxonomy.map((d) => [d.id, d.color]))
    c.font = `12px ${css.fontFamily}`
    c.textAlign = 'center'
    for (const note of nodes) {
      const [x, y] = place(note), [, title, , domain] = map.notes[note]
      c.fillStyle = note === current ? css.getPropertyValue('--act') : colors.get(domain) ?? css.getPropertyValue('--ink3')
      c.beginPath(); c.arc(x, y, note === current ? 7 : 4, 0, Math.PI * 2); c.fill()
      // Names only where there is room for them.
      if (nodes.length <= 40 || shown.k > 1.8 || note === current) {
        c.fillStyle = css.getPropertyValue('--ink2')
        c.fillText(title.length > 24 ? `${title.slice(0, 23)}…` : title, x, y + 18)
      }
    }
  })

  const zoom = (by: number) => setView({ x: shown.x * by, y: shown.y * by, k: Math.min(6, Math.max(0.05, shown.k * by)) })
  return (
    <div className="graph">
      <canvas
        ref={canvas} role="img" aria-label={label} tabIndex={0}
        // Arrows move the picture and + or - zoom it, so that dragging is not the only way.
        onKeyDown={(e) => {
          const move = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] }[e.key]
          if (move) setView({ ...shown, x: shown.x + move[0], y: shown.y + move[1] })
          else if (e.key === '+' || e.key === '=') zoom(1.25)
          else if (e.key === '-') zoom(0.8)
          else return
          e.preventDefault()
        }}
        onPointerDown={(e) => { drag.current = { x: e.clientX, y: e.clientY, moved: false }; e.currentTarget.setPointerCapture(e.pointerId) }}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d) return
          const dx = e.clientX - d.x, dy = e.clientY - d.y
          if (!d.moved && Math.hypot(dx, dy) < 5) return
          drag.current = { x: e.clientX, y: e.clientY, moved: true }
          setView({ ...shown, x: shown.x + dx, y: shown.y + dy })
        }}
        onPointerUp={(e) => {
          const d = drag.current
          drag.current = null
          if (!d || d.moved) return
          const box = e.currentTarget.getBoundingClientRect()
          const near = nodes.map((n) => { const [x, y] = place(n); return [Math.hypot(x - (e.clientX - box.left), y - (e.clientY - box.top)), n] }).sort((a, b) => a[0] - b[0])[0]
          if (near && near[0] < 20) onOpen(near[1])
        }}
      />
      <div className="row graphtools">
        <Button type="button" className="btn small" aria-label={t('context.zoomOut')} onClick={() => zoom(0.8)}>−</Button>
        <Button type="button" className="btn small" aria-label={t('context.zoomIn')} onClick={() => zoom(1.25)}>+</Button>
        <Button type="button" className="btn small" onClick={() => setView(null)}>{t('context.fit')}</Button>
      </div>
    </div>
  )
}
