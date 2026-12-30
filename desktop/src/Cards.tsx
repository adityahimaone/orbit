import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { call, on, tell } from './api'
import { ENTER, LEAVE, outline, progress } from './blob'
import type { Card, Deck, From } from './types'
import { useNow } from './Popover'
import { Button, Icon, IconButton, type IconName } from './ui'
import { span, w } from './words'

/** The window is wider than a card, for its shadow. */
const EDGE = 16
const WIDTH = 344
/** Between the bar and the first card, and between two cards. */
const GAP = 8
const UNDER = 32
const MORE = 40

const ICON: Record<Card['kind'], [IconName, string]> = {
  meeting: ['today', 'act'], approval: ['shield', 'wrn'], ask: ['chat', 'act'], run: ['okay', 'ok'], alert: ['fail', 'dng'], renewal: ['ren', 'wrn'], focus: ['clock', 'act'], computer: ['dev', 'wrn'], app: ['info', 'act'],
}
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

type Held = Card & { leaves: boolean }

/** Notifications that grow out of the icon in the status bar and go back into it. */
export function Cards() {
  const t = w()
  const [all, setAll] = useState<Held[]>([])
  const [more, setMore] = useState(0)
  const [from, setFrom] = useState<From>({ x: EDGE + WIDTH / 2, width: 24 })
  const [tall, setTall] = useState<Record<number, number>>({})
  /** The window has its size and is seen, so what moves in it is seen too. */
  const [ready, setReady] = useState(false)
  const lit = useRef(0), had = useRef(false)

  useEffect(() => {
    const take = (d: Deck) => {
      setMore(d.more)
      // What is gone from the list stays here until it has left the screen, in its old place.
      setAll((old) => {
        const next: Held[] = d.cards.map((c) => ({ ...c, hidden: d.hidden, leaves: false }))
        old.forEach((o, i) => { if (!d.cards.some((c) => c.id === o.id)) next.splice(Math.min(i, next.length), 0, { ...o, leaves: true }) })
        return next
      })
    }
    let heard = false
    const offs = [on<Deck>('cards', (d) => { heard = true; take(d) }), on<From>('from', setFrom)]
    call<{ now: Deck; from: From }>('cards').then((r) => { setFrom(r.from); if (!heard) take(r.now) }, () => {})
    return () => offs.forEach((f) => f())
  }, [])

  const light = () => {
    tell('card_light', { on: true })
    clearTimeout(lit.current)
    lit.current = window.setTimeout(() => tell('card_light', { on: false }), ENTER)
  }
  const stays = all.filter((c) => !c.leaves)
  let y = 0
  const places = new Map(all.map((c) => { const at = y; if (!c.leaves) y += GAP + (tall[c.id] ?? 0); return [c.id, at] }))
  const known = all.every((c) => tall[c.id]), height = y + (more > 0 ? MORE : 0) + UNDER
  const moves = all.some((c) => c.leaves)

  // It grows before something comes and shrinks after something left, so nothing is cut off.
  const last = useRef(0)
  useEffect(() => {
    if (!known || (moves && height < last.current) || (!all.length && !had.current)) return
    if (!all.length) { tell('close'); return }
    had.current = true
    last.current = height
    call('fit', { height }).then(() => setReady(true), () => {})
  }, [all.length, known, height, moves])

  return (
    <div className="cards" role="log" aria-live="polite" aria-label={t.notes}>
      {all.map((c) => (
        <One key={c.id} card={c} y={places.get(c.id) ?? 0} from={from.x - EDGE} icon={from.width} ready={ready} light={light}
          measured={(h) => setTall((x) => (x[c.id] === h ? x : { ...x, [c.id]: h }))} left={() => setAll((x) => x.filter((o) => o.id !== c.id))} />
      ))}
      {more > 0 && stays.length > 0 && <div className="more-cards" style={{ transform: `translateY(${y + GAP}px)` }}><Button small onClick={() => tell('card_more')}>{t.moreCards(more)}</Button></div>}
    </div>
  )
}

function One({ card: c, y, from, icon, ready, light, measured, left }: { card: Held; y: number; from: number; icon: number; ready: boolean; light: () => void; measured: (h: number) => void; left: () => void }) {
  const t = w(), now = useNow(5)
  const body = useRef<HTMLDivElement>(null), face = useRef<HTMLDivElement>(null), path = useRef<SVGPathElement>(null)
  const [height, setHeight] = useState(0)
  const [state, setState] = useState<'waits' | 'comes' | 'there' | 'goes'>('waits')
  const [over, setOver] = useState(false)
  const at = useRef(0)
  useLayoutEffect(() => {
    const el = face.current!, read = () => { setHeight(el.offsetHeight); measured(el.offsetHeight) }
    read()
    const watch = new ResizeObserver(read)
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  const draw = (p: number) => {
    at.current = p
    const line = outline({ width: WIDTH, height, gap: GAP, x: from, icon: Math.min(72, Math.max(20, icon)) }, p)
    path.current?.setAttribute('d', line)
    if (body.current) body.current.style.clipPath = p < 1 ? `path('${line}')` : 'none'
  }
  // One line is drawn again for each frame while it moves, and none after that.
  const go = c.leaves
  useEffect(() => {
    if (!ready || !height) return
    if (!go && at.current === 1) return draw(1)
    setState(go ? 'goes' : 'comes')
    light()
    const end = () => { if (go) left(); else { draw(1); setState('there') } }
    if (still()) { draw(1); const x = setTimeout(end, 150); return () => clearTimeout(x) }
    let start = 0, frame = 0
    const step = (ms: number) => {
      start ||= ms
      const p = progress(ms - start, go)
      draw(p)
      if (ms - start < (go ? LEAVE : ENTER)) frame = requestAnimationFrame(step)
      else end()
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [ready, go, height > 0])
  useEffect(() => { if (state === 'there') draw(1) }, [height, state])

  // The pointer keeps it. Rust is asked, because a window that never gets the keys is not told.
  const { stay, id } = c, here = state === 'there'
  useEffect(() => {
    if (!here || stay === null) return
    let used = 0, held = false
    const x = setInterval(() => {
      call<boolean>('card_over').then((o) => { held = o; setOver(o) }, () => {})
      if (!held) used += 0.4
      if (used >= stay) { clearInterval(x); tell('card_gone', { id }) }
    }, 400)
    return () => clearInterval(x)
  }, [here, stay, id])

  const [name, tone] = c.hidden ? (['lock', 'act'] as const) : ICON[c.kind]
  const minutes = (s: number) => span(Math.max(1, Math.ceil(s / 60)))
  const when = c.at ? (c.at > now ? t.inTime(minutes(c.at - now)) : t.now) : c.kind === 'approval' && c.until ? t.left(minutes(c.until - now)) : ''
  const press = (key: number | null) => tell('card_press', { id, key })
  return (
    <div className={`card-note ${state}`} style={{ transform: `translateY(${y}px)` }}>
      <div className="glow" style={{ top: GAP, height }} />
      <svg width={WIDTH} height={GAP + height} aria-hidden="true"><path ref={path} /></svg>
      <div className="inner" ref={body}>
        <div className="face" ref={face}>
          <span className={`sign ${tone}`}><Icon name={name} size={17} /></span>
          <div className="words">
            <div className="first-line"><div className="t">{c.title}</div>{when && <span className="n">{when}</span>}<IconButton label={`${t.close}: ${c.title}`} icon="x" onClick={() => tell('card_gone', { id })} /></div>
            {(c.body || c.hidden) && <div className="n clamp">{c.hidden ? t.hidden : c.body}</div>}
            <div className="acts">
              {c.keys.map((k, i) => <Button key={k.label} small tone={k.tone} onClick={() => press(i)}><span className="cut">{k.label}</span></Button>)}
              {!c.keys.length && <Button small tone="primary" onClick={() => press(null)}>{t.showIt}</Button>}
            </div>
          </div>
          {stay !== null && here && <i className="until" style={{ animationDuration: `${stay}s`, animationPlayState: over ? 'paused' : 'running' } as CSSProperties} />}
        </div>
      </div>
    </div>
  )
}
