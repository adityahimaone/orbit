// What the status bar of a Mac shows, chosen by its picture.
import dotted from '../src-tauri/icons/tray-mac-dot.png'
import plain from '../src-tauri/icons/tray-mac.png'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { call, useKept } from './api'
import { Head, Line, Sub } from './care'
import { c } from './careWords'
import type { BarItem, BarStyle, Looks, Readout, Settings, View } from './types'
import { Chip, Choice, Icon, IconButton, Menu, Skeleton, Switch, Trouble } from './ui'

const ITEMS: BarItem[] = ['cpu', 'ram', 'net', 'temp', 'fan', 'disk', 'power']
const STYLES: BarStyle[] = ['stacked', 'text', 'compact', 'graph']
/** What macOS leaves free on both sides of an item. */
const SIDES = 12

/** The same text in the same font as in src-tauri/src/tray.rs. */
function Shown({ look, icon, dot, wide }: { look: Readout; icon: boolean; dot: boolean; wide?: (n: number) => void }) {
  const root = useRef<HTMLSpanElement>(null), had = useRef(0)
  useLayoutEffect(() => {
    const n = Math.round(root.current!.offsetWidth) + SIDES
    if (wide && n !== had.current) { had.current = n; wide(n) }
  })
  return (
    <span className="in-bar" ref={root} aria-hidden="true">
      {icon && <span className="planet"><i style={{ maskImage: `url(${dot ? dotted : plain})`, WebkitMaskImage: `url(${dot ? dotted : plain})` }} /></span>}
      {look && ('two' in look ? <span className="two">{look.two[0]}{dot && !icon && <b>{' ●'}</b>}{'\n'}{look.two[1]}{dot && !icon && '  '}</span> : <span className="one">{look.line}{dot && !icon && <b>{' ●'}</b>}</span>)}
    </span>
  )
}

export function BarPage({ view, save, error }: { view: View; save: (part: Partial<Settings>) => void; error: string }) {
  const t = c(), s = view.settings, off = s.off.includes('monitor')
  const [looks, setLooks] = useState<Looks | null>(null)
  const [wides, setWides] = useState<Record<string, number>>({})
  /** What was chosen before the icon alone, for the way back. */
  const [before, keep] = useKept<BarItem[]>('bar.before', ['ram', 'cpu'])
  const mine = JSON.stringify([s.bar, s.bar_style, s.bar_auto, s.bar_icon])
  useEffect(() => {
    let gone = false
    const read = () => { call<Looks>('bar_looks').then((r) => { if (!gone) setLooks(r) }, () => {}) }
    read()
    const x = setInterval(read, 2000)
    return () => { gone = true; clearInterval(x) }
  }, [mine])
  if (!looks) return <Skeleton />
  const only = !s.bar.length && !s.bar_auto, now = only ? 'icon' : s.bar_style
  const needs = s.bar_needs && view.counts.asks > 0
  const pick = (id: string) => {
    if (id === 'icon') { if (s.bar.length) keep(s.bar); return save({ bar: [], bar_auto: false }) }
    save({ bar_style: id as BarStyle, bar: s.bar.length || s.bar_auto ? s.bar : before })
  }
  const move = (i: BarItem) => { const at = s.bar.indexOf(i), next = [...s.bar]; next.splice(at, 1); next.splice(at - 1, 0, i); save({ bar: next }) }
  /** The two lines trade places when the other one's value is taken. */
  const put = (at: 0 | 1, i: BarItem) => { const two = [s.bar[0] ?? 'ram', s.bar[1] ?? 'cpu'] as BarItem[]; if (two[1 - at] === i) two[1 - at] = two[at]; two[at] = i; save({ bar: [...two, ...s.bar.slice(2).filter((x) => !two.includes(x))] }) }
  const look = only ? null : looks.looks[s.bar_style], icon = !look || s.bar_icon
  const tiles = [...STYLES.map((id) => ({ id: id as string, look: looks.looks[id], name: t.styles[id] })), { id: 'icon', look: null, name: t.barIcon }]
  return (
    <>
      <Head title={t.barTitle} text={t.barText} />
      <div className="pad"><Trouble text={error || (off ? t.off_monitor : '')} />
        <div className="menu-bar"><Shown look={look} icon={icon} dot={needs} /><span className="others" aria-hidden="true"><Icon name="search" size={15} /><span className="one">{new Date().toLocaleTimeString(s.lang, { hour: '2-digit', minute: '2-digit' })}</span></span></div>
        {looks.width !== null && <div className="n">{t.wideNow(Math.round(looks.width))}</div>}
        <Sub>{t.style}</Sub>
        <Choice wrap label={t.style} value={now as string} onPick={pick} options={tiles.map(({ id, look, name }) => ({ id, label: (
          <span className="look"><span className="look-bar"><Shown look={look} icon={!look || s.bar_icon} dot={needs} wide={(n) => setWides((x) => ({ ...x, [id]: n }))} /></span><span>{name}</span><span className="n">{t.wide(wides[id] ?? 0)}</span></span>
        ) }))} />
        {!only && (s.bar_style === 'stacked' ? ([[0, t.topLine], [1, t.bottomLine]] as const).map(([at, label]) => {
          const own = s.bar[at]
          return <Line key={at} label={label}><Menu label={label} value={own ? t.item[own] : t.unknown} items={ITEMS.map((i) => ({ label: t.item[i], on: i === own, run: () => put(at, i) }))} /></Line>
        }) : <>
          <Line label={t.items}><div className="chips wrap" role="group" aria-label={t.items}>{ITEMS.map((i) => <button key={i} type="button" aria-pressed={s.bar.includes(i)} disabled={!s.bar_auto && s.bar.length === 1 && s.bar[0] === i} onClick={() => save({ bar: s.bar.includes(i) ? s.bar.filter((x) => x !== i) : [...s.bar, i] })}>{t.item[i]}</button>)}</div></Line>
          {s.bar.length > 1 && <Line label={t.order}><div className="chips wrap">{s.bar.map((i, at) => <span key={i} className="order">{at > 0 && <IconButton label={t.moveUp(t.item[i])} icon="left" onClick={() => move(i)} />}<Chip>{t.item[i]}</Chip></span>)}</div></Line>}
        </>)}
        {!only && <>
          <Line label={t.auto} note={s.bar_auto && s.bar.length > 1 ? t.oneShows : t.autoNote}><Switch label={t.auto} on={s.bar_auto} onChange={(bar_auto) => save({ bar_auto })} /></Line>
          <Line label={t.keepIcon}><Switch label={t.keepIcon} on={s.bar_icon} onChange={(bar_icon) => save({ bar_icon })} /></Line>
          <Line label={t.every} note={t.everyNote}><Choice label={t.every} value={s.bar_every} options={[1, 2, 5].map((id) => ({ id, label: t.seconds(id) }))} onPick={(bar_every) => save({ bar_every })} /></Line>
        </>}
        <Line label={t.dot} note={t.dotNote}><Switch label={t.dot} on={s.bar_needs} onChange={(bar_needs) => save({ bar_needs })} /></Line>
        <Line label={t.countDown} note={t.countDownNote}><Switch label={t.countDown} on={s.bar_meeting} onChange={(bar_meeting) => save({ bar_meeting })} /></Line>
      </div>
    </>
  )
}
