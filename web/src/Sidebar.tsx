import { Fragment, lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent, type PointerEvent } from 'react'
import { t } from './i18n'
import { Badge } from './Logo'
import { locate, menu, type Entry } from './nav'
import { Button } from './ui/button'
import { Icon } from './ui/icons'
import { NavLink } from './ui/link'
import { Scroll } from './ui/scroll'

const AccountMenu = lazy(() => import('./parts/AccountMenu'))

const MIN = 208, MAX = 380, NORMAL = 260, RAIL = 57
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches
const Label = ({ text }: { text: string }) => <span className="t">{text}</span>

type TreeProps = { rail?: boolean; url: string; go: (to: string) => void; count: (module?: string, also?: string) => number }

/** Groups, pages and sections. The sidebar and the phone menu show the same tree. */
export function Tree({ url, go, count, rail }: TreeProps) {
  const here = locate(url)
  const active = here.child?.to ?? here.entry.to
  const [open, setOpen] = useState<string[]>(() => [...new Set([...(localStorage.getItem('orbit.open') ?? 'work,tools').split(','), here.entry.id])])
  const root = useRef<HTMLDivElement>(null)
  const last = useRef<{ at: string; box: DOMRect } | null>(null)

  // Going to a page opens its section. Closing it afterwards is still possible.
  useEffect(() => { if (here.child) setOpen((o) => (o.includes(here.entry.id) ? o : [...o, here.entry.id])) }, [here.entry.id, !!here.child])
  useEffect(() => { localStorage.setItem('orbit.open', open.join(',')) }, [open])

  // The blue pill slides from the page before to this one.
  useLayoutEffect(() => {
    const pill = root.current?.querySelector<HTMLElement>('.pill')
    if (!pill) return
    const box = pill.getBoundingClientRect(), from = last.current
    if (from && from.at !== active && !still()) {
      pill.animate([{ transform: `translate(${from.box.left - box.left}px,${from.box.top - box.top}px)`, width: `${from.box.width}px` }, { transform: 'none', width: `${box.width}px` }], { duration: 340, easing: 'cubic-bezier(.23,1,.32,1)' })
    }
    // A page further down the list comes into view once its section has opened.
    if (!from || from.at !== active) setTimeout(() => pill.isConnected && pill.parentElement?.scrollIntoView({ block: 'nearest' }), 260)
    last.current = { at: active!, box }
  })

  const flag = (e: Entry) => count(e.module, e.also) > 0 && <span className="badge" aria-label={t('nav.needsAttention', { count: count(e.module, e.also) })}>{count(e.module, e.also)}</span>

  const entry = (e: Entry) => {
    if (!e.children) {
      const on = e === here.entry
      return <NavLink className={`navlink${on ? ' on' : ''}`} to={e.to!} go={go} current={on}>{on && <span className="pill" />}<Icon name={e.icon} /><Label text={t(e.label)} />{flag(e)}</NavLink>
    }
    const shown = !rail && open.includes(e.id)
    const within = e === here.entry
    // A closed section carries the mark for the page inside it.
    const on = within && !shown
    return (
      <>
        <Button type="button" className={`navlink${on ? ' on' : within ? ' within' : ''}`} aria-expanded={shown} aria-controls={`nav-${e.id}`} onClick={() => setOpen(shown ? open.filter((x) => x !== e.id) : [...open, e.id])}>
          {on && <span className="pill" />}<Icon name={e.icon} /><Label text={t(e.label)} />{flag(e)}<span className="chev"><Icon name="right" size={13} /></span>
        </Button>
        <div className={`sub${shown ? ' open' : ''}`} id={`nav-${e.id}`}>
          <div>
            <ul>
              {e.children.map((c) => {
                const now = within && c === here.child
                return <li key={c.to}><NavLink className={`navlink${now ? ' on' : ''}`} to={c.to} go={go} current={now}>{now && shown && <span className="pill" />}<Label text={t(c.label)} /></NavLink></li>
              })}
            </ul>
          </div>
        </div>
      </>
    )
  }

  return (
    <div className="tree" ref={root}>
      {menu.map((g, i) => (
        <Fragment key={i}>
          {g.label && <p className="grouplabel" id={`group-${i}`}><span><span>{t(g.label)}</span></span></p>}
          <ul aria-labelledby={g.label && `group-${i}`}>{g.entries.map((e) => <li key={e.id}>{entry(e)}</li>)}</ul>
        </Fragment>
      ))}
    </div>
  )
}

/** The Orbit button at the top. Its menu loads when it is first opened. */
function Account({ go, onLock, hasPin }: { go: (to: string) => void; onLock: () => void; hasPin: boolean }) {
  const [asked, setAsked] = useState(false)
  const face = <><Badge size={30} /><span><strong>{'Orbit'}</strong><small>{t('nav.plane')}</small></span><Icon name="updown" size={15} /></>
  const plain = <Button type="button" className="account" aria-haspopup="menu" aria-label={t('nav.menu')} onClick={() => setAsked(true)}>{face}</Button>
  return asked ? <Suspense fallback={plain}><AccountMenu go={go} onLock={onLock} hasPin={hasPin}>{face}</AccountMenu></Suspense> : plain
}

/**
 * Works like the sidebar of the Cloudflare dashboard: groups, sections that open in place, a rail of icons
 * when collapsed that opens over the page on hover or focus, and an edge to drag.
 */
export function Sidebar({ onSearch, onLock, hasPin, ...tree }: TreeProps & { onSearch: () => void; onLock: () => void; hasPin: boolean }) {
  const [mini, setMini] = useState(() => localStorage.getItem('orbit.nav') === 'mini')
  const [peek, setPeek] = useState(false)
  const [drag, setDrag] = useState(false)
  const [width, setWidth] = useState(() => Math.min(MAX, Math.max(MIN, Number(localStorage.getItem('orbit.navwidth')) || NORMAL)))
  const timer = useRef(0)
  const box = useRef<HTMLElement>(null)
  const state = !mini ? 'expanded' : peek ? 'peeking' : 'collapsed'

  const collapse = (on: boolean) => { clearTimeout(timer.current); setMini(on); setPeek(false); localStorage.setItem('orbit.nav', on ? 'mini' : '') }
  const size = (w: number) => { const next = Math.round(Math.min(MAX, Math.max(MIN, w))); setWidth(next); localStorage.setItem('orbit.navwidth', String(next)) }
  const later = (on: boolean, ms: number) => { clearTimeout(timer.current); timer.current = window.setTimeout(() => setPeek(on), ms) }
  useEffect(() => () => clearTimeout(timer.current), [])

  const hover = (on: boolean) => (e: PointerEvent) => {
    if (!mini || drag || e.pointerType !== 'mouse') return
    // An open menu belongs to the sidebar, although it is drawn outside of it.
    if (!on && box.current?.querySelector('.account[aria-expanded=true]')) return
    later(on, on ? 90 : 160)
  }
  const focus = (e: FocusEvent) => { if (mini && (e.target as HTMLElement).matches(':focus-visible')) later(true, 0) }
  const blur = (e: FocusEvent) => { if (mini && !box.current?.contains(e.relatedTarget as Node | null) && !box.current?.matches(':hover')) later(false, 60) }

  const pull = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button) return
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    setDrag(true)
    let shut = mini
    const move = (m: globalThis.PointerEvent) => {
      const x = m.clientX
      if (x < MIN * 0.65) { if (!shut) { shut = true; collapse(true) } } else { if (shut) { shut = false; collapse(false) } size(x) }
    }
    const end = () => { setDrag(false); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', end); el.removeEventListener('pointercancel', end) }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', end)
    el.addEventListener('pointercancel', end)
  }
  const keys = (e: KeyboardEvent) => {
    const by = { ArrowLeft: -16, ArrowRight: 16 }[e.key]
    if (by) { e.preventDefault(); if (by > 0 && mini) collapse(false); else if (by < 0 && width <= MIN) collapse(true); else size(width + by) }
    if (e.key === 'Home') { e.preventDefault(); collapse(false); size(MIN) }
    if (e.key === 'End') { e.preventDefault(); collapse(false); size(MAX) }
  }

  return (
    <aside className="side" ref={box} data-state={state} data-drag={drag || undefined} style={{ '--w': `${width}px` } as CSSProperties} onPointerEnter={hover(true)} onPointerLeave={hover(false)} onFocus={focus} onBlur={blur}>
      <div className="sidebox">
        <div className="sidehead"><Account go={tree.go} onLock={onLock} hasPin={hasPin} /></div>
        <Button type="button" className="quick" aria-keyshortcuts="Control+K Meta+K" onClick={onSearch}><Icon name="search" size={16} /><span>{t('nav.search')}</span><kbd>{/Mac/.test(navigator.platform) ? '⌘K' : 'Ctrl K'}</kbd></Button>
        <nav className="sidescroll" aria-label={t('app.mainNav')}><Scroll label={t('app.mainNav')} className="fill"><Tree {...tree} rail={state === 'collapsed'} /></Scroll></nav>
        <div className="sidefoot"><Button type="button" className="icon" aria-label={t(mini ? 'nav.expand' : 'nav.collapse')} aria-expanded={!mini} onClick={() => collapse(!mini)}><Icon name="side" /></Button></div>
      </div>
      <div className="resize" role="separator" tabIndex={0} aria-orientation="vertical" aria-label={t('nav.resize')} aria-valuenow={mini ? RAIL : width} aria-valuemin={RAIL} aria-valuemax={MAX} onPointerDown={pull} onDoubleClick={() => { collapse(false); size(NORMAL) }} onKeyDown={keys} />
    </aside>
  )
}
