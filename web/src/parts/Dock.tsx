// The terminal panel at the bottom of every page: tabs, minimized, part of the screen or all of it.
import { lazy, Suspense, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { t } from '../i18n'
import { useLocked } from '../locks'
import { useLive } from '../live'
import { dropTerm, showTerm, sizeTerms, useTerms, type Host } from '../terms'
import { Button } from '../ui/button'
import { Icon } from '../ui/icons'
import { connect } from './openShell'

const Pane = lazy(() => import('./Terminal'))
const StepUp = lazy(() => import('./StepUp'))

const HEIGHT = 'orbit.term.height'
const clamp = (v: number) => Math.min(85, Math.max(25, Math.round(v)))

export default function Dock() {
  const { list, active, size } = useTerms()
  const found = useLive<{ terminals?: Host[] }>('/api/m/devices/list').data
  const hosts = found?.terminals ?? []
  const [height, setHeight] = useState(() => clamp(Number(localStorage.getItem(HEIGHT)) || 50))
  const [menu, setMenu] = useState(false)
  const [asking, setAsking] = useState<Host | null>(null)
  const [dead, setDead] = useState<string[]>([])
  const panel = useRef<HTMLElement>(null)
  const plus = useRef<HTMLSpanElement>(null)
  const toPlus = () => plus.current?.querySelector('button')?.focus()
  // Full screen covers the page, so Tab must not wander into what is behind it.
  useEffect(() => {
    if (size !== 'full') return
    const off: HTMLElement[] = []
    for (let el: HTMLElement | null = panel.current; el && el !== document.body; el = el.parentElement) {
      for (const other of el.parentElement?.children ?? []) {
        if (other === el || !(other instanceof HTMLElement) || other.inert || other.matches('[role=region],ol,dialog')) continue
        other.inert = true
        off.push(other)
      }
    }
    return () => off.forEach((o) => { o.inert = false })
  }, [size])
  const locked = useLocked('devices.terminal')
  // Escape in the shell belongs to the program running there, so only the panel's own controls take it.
  const escape = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || asking || (e.target as HTMLElement).closest('.shellbox')) return
    if (menu) { setMenu(false); toPlus() } else if (size === 'full') sizeTerms('open')
  }
  const resize = (v: number) => { setHeight(clamp(v)); localStorage.setItem(HEIGHT, String(clamp(v))) }
  const grab = (e: PointerEvent<HTMLDivElement>) => e.currentTarget.setPointerCapture(e.pointerId)
  const drag = (e: PointerEvent<HTMLDivElement>) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) resize(((innerHeight - e.clientY) / innerHeight) * 100) }
  const step = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    e.preventDefault()
    resize(height + (e.key === 'ArrowUp' ? 5 : -5))
  }
  return (
    <section ref={panel} onKeyDown={escape} className={`dock ${size}`} style={size === 'open' ? { height: `${height}dvh` } : undefined} aria-label={t('net.term.panel')}>
      {size === 'open' && <div className="dockgrip" role="separator" aria-orientation="horizontal" aria-label={t('net.term.resize')} aria-valuenow={height} aria-valuemin={25} aria-valuemax={85} tabIndex={0} onPointerDown={grab} onPointerMove={drag} onKeyDown={step} />}
      <div className="dockbar">
        <div className="docktabs">
          {list.map((s) => (
            <span key={s.key} className={`docktab${s.key === active ? ' on' : ''}`}>
              <Button type="button" className={`btn small quiet${dead.includes(s.key) ? ' dead' : ''}`} aria-current={s.key === active || undefined} aria-label={dead.includes(s.key) ? `${s.id}: ${t('net.term.ended')}` : undefined} onClick={() => showTerm(s.key)}><Icon name="terminal" size={14} />{s.id}</Button>
              <Button type="button" className="icon" aria-label={t('net.term.closeTab', { name: s.id })} onClick={() => { toPlus(); dropTerm(s.key) }}><Icon name="x" size={14} /></Button>
            </span>
          ))}
          <span ref={plus}><Button type="button" className="icon" aria-label={t('net.term.add')} aria-expanded={menu} onClick={() => setMenu(!menu)}><Icon name="plus" size={16} /></Button></span>
        </div>
        <Button type="button" className="btn small" onClick={() => sizeTerms(size === 'min' ? 'open' : 'min')}>{t(size === 'min' ? 'net.term.restore' : 'net.term.min')}</Button>
        <Button type="button" className="icon" aria-label={t(size === 'full' ? 'net.term.leave' : 'net.term.full')} aria-pressed={size === 'full'} onClick={() => sizeTerms(size === 'full' ? 'open' : 'full')}><Icon name="size" size={16} /></Button>
      </div>
      {menu && (
        <div className="hostmenu">
          {hosts.map((h) => <Button key={`${h.machine}/${h.id}`} type="button" className="btn small" onClick={() => { toPlus(); setMenu(false); if (locked) setAsking(h); else void connect(h) }}>{t('net.term.open', { name: h.id })}</Button>)}
          {!hosts.length && <p className="m" role="status">{t(found ? 'net.term.none' : 'net.term.opening')}</p>}
        </div>
      )}
      <div className="dockbody">
        {list.map((s) => (
          <Suspense key={s.key} fallback={null}>
            <Pane machine={s.machine} ticket={s.ticket} shown={s.key === active && size !== 'min'} onEnd={() => setDead((d) => [...d, s.key])} />
          </Suspense>
        ))}
      </div>
      {asking && <Suspense fallback={null}><StepUp title={t('net.term.open', { name: asking.id })} text={t('net.term.confirm')} onProof={(proof) => { setAsking(null); void connect(asking, proof) }} onClose={() => setAsking(null)} /></Suspense>}
    </section>
  )
}
