// Orbit's own charts: ranked rows, segmented bars, treemap, columns, flow, heatmap and dial. They measure the space they get and
// decide what fits, so labels never touch and what is left out is counted. Lines are in viz.tsx.
import { createContext, type CSSProperties, type FocusEvent, type PointerEvent, type ReactNode, type RefObject, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { number, type Mark } from '../format'
import { t } from '../i18n'
import type { Part as WidgetPart } from '../layout'
import { capacity, dialFit, type FlowLink, flowLayout, type FlowNode, labelStep, shorten, treemap, type Part } from '../plot'
import { Button } from './button'
import { Dot } from './kit'
import { Scroll } from './scroll'
import { type Slot, Strip } from './strip'

export type Size = { w: number; h: number }
export function useSize<T extends HTMLElement>(): [RefObject<T | null>, Size] {
  const ref = useRef<T>(null)
  const [size, setSize] = useState<Size>({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const read = () => setSize((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }))
    read()
    const watch = new ResizeObserver(read)
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  return [ref, size]
}

/** Shades of the group colour for parts that are not a status. */
export const shade = (i: number) => `var(--g${Math.min(4, i + 1)})`
export const markColor: Partial<Record<Mark, string>> = { warn: 'var(--wrn)', danger: 'var(--dng)', unknown: 'var(--ch-muted)', off: 'var(--ch-muted)' }

/** Lines of text for `data-tip`: the first is the title. */
export const tip = (...lines: (string | false | undefined)[]) => lines.filter(Boolean).join('\n')

/** Shows the `data-tip` of what is under the pointer, tapped or focused. */
export function TipArea({ className, children, box, ...rest }: { className?: string; children: ReactNode; box?: RefObject<HTMLDivElement | null>; role?: string; 'aria-label'?: string; style?: CSSProperties }) {
  const [at, setAt] = useState<{ x: number; y: number; text: string } | null>(null)
  const [pos, setPos] = useState({ left: 0, top: 0 })
  const pop = useRef<HTMLDivElement>(null)
  const show = (target: EventTarget, x?: number, y?: number) => {
    const el = (target as Element).closest<HTMLElement>('[data-tip]')
    if (!el?.dataset.tip) return setAt(null)
    const r = el.getBoundingClientRect()
    setAt({ x: x ?? r.left + r.width / 2, y: y ?? r.top, text: el.dataset.tip })
  }
  useLayoutEffect(() => {
    if (!at || !pop.current) return
    const { offsetWidth: w, offsetHeight: h } = pop.current
    const left = Math.max(8, Math.min(at.x + 14, innerWidth - w - 8))
    setPos({ left, top: at.y - h - 12 < 8 ? at.y + 18 : at.y - h - 12 })
  }, [at])
  // After a tap the tip stays until the next tap or a scroll.
  useEffect(() => {
    if (!at) return
    const close = () => setAt(null)
    addEventListener('pointerdown', close, true)
    addEventListener('scroll', close, true)
    return () => { removeEventListener('pointerdown', close, true); removeEventListener('scroll', close, true) }
  }, [at])
  const [title, ...lines] = at?.text.split('\n') ?? []
  return (
    <div
      {...rest} ref={box} className={className}
      onPointerMove={(e: PointerEvent) => e.pointerType !== 'touch' && show(e.target, e.clientX, e.clientY)}
      onPointerUp={(e: PointerEvent) => e.pointerType === 'touch' && show(e.target, e.clientX, e.clientY)}
      onPointerLeave={(e: PointerEvent) => e.pointerType !== 'touch' && setAt(null)}
      onFocus={(e: FocusEvent) => (e.target as Element).matches(':focus-visible') && show(e.target)}
      onBlur={() => setAt(null)}
    >
      {children}
      {at && createPortal(<div ref={pop} className="plottip" style={pos} aria-hidden="true"><strong>{title}</strong>{lines.map((l, i) => <span key={i}>{l}</span>)}</div>, document.body)}
    </div>
  )
}

/** A name on one line. When it is too long the middle goes, because similar names often differ only at the end. */
export function Name({ text }: { text: string }) {
  const [ref, { w }] = useSize<HTMLSpanElement>()
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    // Real widths: scrollWidth is rounded, and half a pixel too much would add the browser's own ellipsis to ours.
    const range = document.createRange()
    const over = () => (range.selectNodeContents(el), range.getBoundingClientRect().width > el.getBoundingClientRect().width)
    const fit = () => {
      el.textContent = text
      if (!over()) return
      let n = Math.min(text.length - 1, Math.floor((text.length * el.clientWidth) / el.scrollWidth) + 2)
      do el.textContent = shorten(text, n)
      while (--n > 3 && over())
    }
    fit()
    // The first text may be measured before the font is there.
    if (document.fonts?.status === 'loading') void document.fonts.ready.then(fit)
  }, [ref, text, w])
  return <><span className="cut" ref={ref} aria-hidden="true" /><span className="sr">{text}</span></>
}

export type RowPart = Part & { color: string; mark?: Mark }
/** One line of a ranked chart: a bar for `value`, a stacked bar for `parts`, or a strip of days for `slots`. */
export type Row = {
  id: string
  name: string
  text: string
  /** Trouble gets a shape next to the number as well as a colour. */
  mark?: Mark
  value?: number
  color?: string
  parts?: RowPart[]
  slots?: readonly Slot[]
  note?: string
  open?: () => void
}

function Track({ row, max, width }: { row: Row; max: number; width: number }) {
  // Five pixels for a day is the least that can still be told apart.
  if (row.slots) {
    // Days before the first measurement say nothing, so two weeks are the least that is shown.
    const first = row.slots.findIndex((s) => s !== null)
    const known = first < 0 ? 14 : Math.max(14, row.slots.length - first)
    return <Strip slots={row.slots.slice(-Math.max(7, Math.min(known, Math.floor(width / 5))))} label={`${row.name}: ${row.text}`} />
  }
  if (row.parts) {
    const sum = row.parts.reduce((n, p) => n + p.value, 0)
    return (
      <span className="track"><span className="trackparts" style={{ width: `${max ? (sum / max) * 100 : 0}%` }}>
        {row.parts.filter((p) => p.value > 0).map((p) => <i key={p.id} style={{ flexGrow: p.value, background: p.color }} />)}
      </span></span>
    )
  }
  const part = max ? Math.max(0, Math.min(1, (row.value ?? 0) / max)) : 0
  return <span className="track">{part > 0 && <i className="fill" style={{ width: `${part * 100}%`, background: row.color ?? (row.mark && markColor[row.mark]) ?? 'var(--g1)' }} />}</span>
}

const describe = (r: Row) => tip(r.name, r.text, ...(r.parts?.filter((p) => p.value > 0).map((p) => `${p.name}: ${number(p.value)}`) ?? []), r.note)

/**
 * Ranked rows. `fit` shows what the space allows and counts the rest, `scroll` keeps all rows in reach, and
 * `flow` takes the height it needs, for pages.
 */
export function Rows({ rows, label, max, mode = 'fit', limit = Infinity }: { rows: Row[]; label: string; max?: number; mode?: 'fit' | 'scroll' | 'flow'; limit?: number }) {
  const [ref, { w, h }] = useSize<HTMLDivElement>()
  const two = w < 340
  const top = max ?? Math.max(0, ...rows.map((r) => r.parts?.reduce((n, p) => n + p.value, 0) ?? r.value ?? 0))
  const n = mode === 'fit' ? capacity(rows.length, h, two ? 38 : 30) : Math.min(rows.length, limit)
  // A few rows in a tall space spread out a little instead of leaving it all empty below.
  const least = two ? 38 : 30
  const row = mode === 'flow' || !n ? least : Math.max(least, Math.min(least + 12, Math.floor((h - (n < rows.length ? 20 : 0)) / n)))
  const track = two ? w : w * 0.45
  const list = w > 0 && (
    <ul className={`plotrows${two ? ' two' : ''}`} style={{ '--row': `${row}px` } as CSSProperties}>
      {rows.slice(0, n).map((r) => (
        <li key={r.id} data-tip={describe(r)}>
          <span>{r.open ? <Button type="button" className="link" onClick={r.open} aria-label={`${r.name}, ${r.text}`}><Name text={r.name} /></Button> : <Name text={r.name} />}</span>
          <Track row={r} max={top} width={track} />
          <span className="num">{r.mark && r.mark !== 'ok' && <Dot s={r.mark} />}{r.text}</span>
        </li>
      ))}
    </ul>
  )
  return (
    <TipArea className={`plot ${mode}`} box={ref} role="group" aria-label={label}>
      {mode === 'scroll' ? <Scroll label={label}>{list}</Scroll> : list}
      {w > 0 && n < rows.length && <p className="more">{t('widget.more', { count: rows.length - n })}</p>}
    </TipArea>
  )
}

/** What a colour means, with its number, so colour is never alone. */
export function Legend({ parts, format = number, values = true }: { parts: RowPart[]; format?: (v: number) => string; values?: boolean }) {
  return (
    <ul className="plotlegend">
      {parts.map((p) => (
        <li key={p.id} data-tip={values ? tip(p.name, format(p.value)) : p.name}>
          {p.mark && p.mark !== 'ok' ? <Dot s={p.mark} /> : <i style={{ background: p.color }} />}
          <span className="cut">{p.name}</span>
          {values && <strong>{format(p.value)}</strong>}
        </li>
      ))}
    </ul>
  )
}

/** Parts of one whole. Every part stays visible, however small, and the legend has the numbers. */
export function Segments({ parts, label, format = number }: { parts: RowPart[]; label: string; format?: (v: number) => string }) {
  const some = parts.filter((p) => p.value > 0)
  const total = some.reduce((n, p) => n + p.value, 0)
  const part = (v: number) => (v / total < 0.01 ? '<1%' : `${Math.round((v / total) * 100)}%`)
  return (
    <TipArea className="plot segments" role="group" aria-label={label}>
      <span className="segbar" aria-hidden="true">{some.map((p) => <i key={p.id} style={{ flexGrow: p.value, background: p.color }} data-tip={tip(p.name, `${format(p.value)} · ${part(p.value)}`)} />)}</span>
      <Legend parts={some} format={format} />
    </TipArea>
  )
}

/**
 * A half ring for one share of a limit, with the number inside it. The small marks are where it gets tight.
 * What does not fit inside the ring goes under it, so text never touches the ring.
 */
export function Dial({ value, marks = [], color = 'var(--g1)', label, text, sub, bad, max = 220 }: { value: number; marks?: number[]; color?: string; label: string; text?: string; sub?: string; bad?: boolean; max?: number }) {
  const [ref, { w, h }] = useSize<HTMLDivElement>()
  const part = Math.max(0, Math.min(100, value))
  const arc = 'M16 100A84 84 0 0 1 184 100'
  const room = (under: number) => Math.max(0, Math.floor(Math.min(max, w, ((h - under) * 200) / 104)))
  let width = room(0)
  const fit = dialFit(width, text ?? '', sub)
  // A line that goes under the ring takes its height from the ring.
  const under = (text && !fit.value ? 22 : 0) + (sub && !fit.sub ? 18 : 0)
  if (under) width = room(under)
  const number_ = text && <strong className={bad ? 'bad' : undefined} style={{ fontSize: fit.value ? fit.size : undefined }}>{text}</strong>
  const line = sub && <span className="m">{sub}</span>
  return (
    <div className="dial" role="img" aria-label={label} ref={ref}>
      <div className="dialbox" style={{ width }}>
        <svg viewBox="0 0 200 104" aria-hidden="true">
          <path d={arc} pathLength={100} stroke="var(--ch-track)" />
          {part > 0 && <path d={arc} pathLength={100} stroke={color} strokeDasharray={`${part} 200`} />}
          {marks.map((m) => <path key={m} d={arc} pathLength={100} stroke="var(--card)" strokeDasharray="1 200" strokeDashoffset={-m} />)}
        </svg>
        <p className="dialin">{fit.value && number_}{fit.sub && line}</p>
      </div>
      {under > 0 && <p className="dialout">{!fit.value && number_}{!fit.sub && line}</p>}
    </div>
  )
}

/** The shape of a trend in a table row. The numbers are in the row itself. */
export function Sparkline({ values, color = 'var(--g1)', label }: { values: number[]; color?: string; label: string }) {
  const low = Math.min(...values), span = Math.max(...values) - low
  const line = values.map((v, i) => `${((i / (values.length - 1)) * 100).toFixed(2)} ${(span ? 26 - ((v - low) / span) * 24 : 14).toFixed(2)}`).join('L')
  return (
    <svg className="sparkline" viewBox="0 0 100 28" preserveAspectRatio="none" role="img" aria-label={label}>
      <path d={`M${line}L100 28L0 28Z`} fill={color} opacity=".16" />
      <path d={`M${line}`} fill="none" stroke={color} strokeWidth="1.75" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

/** Share of a whole over many equal kinds. Labels show where they fit; the tip has the rest. */
export function Treemap({ items, label, format = number, height }: { items: (Part & { note?: string })[]; label: string; format?: (v: number) => string; height?: number }) {
  const [ref, { w, h }] = useSize<HTMLDivElement>()
  const total = items.reduce((n, i) => n + i.value, 0)
  const notes = new Map(items.map((i) => [i.id, i.note]))
  const tiles = treemap(items, w + 3, h + 3, t('widget.other'))
  const top = Math.max(1, ...tiles.map((x) => x.value))
  return (
    <TipArea className="plot treemap" box={ref} role="group" aria-label={label} style={height ? { height, flex: 'none' } : undefined}>
      <ul>
        {tiles.map((x) => {
          const wide = x.w - 3, high = x.h - 3
          const value = format(x.value)
          const number_ = wide >= value.length * 9 + 14 && high >= 24
          const name = wide >= 58 && high >= 44
          return (
            <li
              key={x.id} style={{ left: x.x, top: x.y, width: wide, height: high, '--k': `${Math.round(24 + 34 * (x.value / top))}%` } as CSSProperties}
              data-tip={tip(x.folded ? `${x.name} (${number(x.folded)})` : x.name, `${value} · ${Math.max(1, Math.round((x.value / total) * 100))}%`, notes.get(x.id))}
            >
              {name ? <span className="cut">{x.name}</span> : <span className="sr">{x.name}</span>}
              {number_ ? <strong>{value}</strong> : <span className="sr">{value}</span>}
            </li>
          )
        })}
      </ul>
    </TipArea>
  )
}

export type Column = { id: string; label: string; title?: string; parts: RowPart[] }
/** Counts over time. Labels skip columns when there is no room for all of them. */
export function Columns({ columns, label, height }: { columns: Column[]; label: string; height?: number }) {
  const [ref, { w }] = useSize<HTMLDivElement>()
  const sum = (c: Column) => c.parts.reduce((n, p) => n + p.value, 0)
  // The tallest column fills the plot, also when every value is below one, as a cost in dollars can be.
  const top = Math.max(0, ...columns.map(sum)) || 1
  let before = ''
  const step = labelStep(columns.length, w, Math.max(...columns.map((c) => c.label.length)) * 7.5 + 10)
  return (
    <TipArea className={columns.length > 45 ? 'plot columns dense' : 'plot columns'} box={ref} role="group" aria-label={label} style={height ? { height, flex: 'none' } : undefined}>
      <ol>
        {columns.map((c, i) => {
          // Two columns in the same minute do not need the same label twice.
          const named = i % step === 0 && (i + step <= columns.length || step === 1) && c.label !== before
          if (named) before = c.label
          return <li key={c.id} data-tip={tip(c.title ?? c.label, ...c.parts.map((p) => `${p.name}: ${number(p.value)}`))}>
            <span className="colbox"><span className="col" style={{ height: `${(sum(c) / top) * 100}%` }}>
              {c.parts.filter((p) => p.value > 0).map((p) => <i key={p.id} style={{ flexGrow: p.value / sum(c), background: p.color }} />)}
            </span></span>
            <span className="sr">{`${c.title ?? c.label}: ${number(sum(c))}`}</span>
            <span className="collabel" aria-hidden="true">{named ? c.label : ''}</span>
          </li>
        })}
      </ol>
    </TipArea>
  )
}

export type FlowData = { nodes: (FlowNode & { mark?: Mark })[]; links: FlowLink[] }
/** How things move through steps. A block is as tall as what passes through it and carries its own name. */
export function Flow({ data, label, height }: { data: FlowData; label: string; height?: number }) {
  const [ref, { w, h }] = useSize<HTMLDivElement>()
  const steps = Math.max(1, ...data.nodes.map((n) => n.step + 1))
  const block = Math.min(148, Math.floor((w * 0.62) / steps))
  const { blocks, ribbons } = w > 0 && h > 0 ? flowLayout(data.nodes, data.links, w, h, block) : { blocks: [], ribbons: [] }
  const name = new Map(data.nodes.map((n) => [n.id, n.name]))
  const mark = new Map(data.nodes.map((n) => [n.id, n.mark]))
  return (
    <TipArea className="plot flowmap" box={ref} role="group" aria-label={label} style={height ? { height, flex: 'none' } : undefined}>
      <svg width={w} height={h} aria-hidden="true">
        {ribbons.map((r) => {
          const mid = (r.x0 + r.x1) / 2
          return <path key={`${r.from} ${r.to}`} d={`M${r.x0} ${r.y0}C${mid} ${r.y0} ${mid} ${r.y1} ${r.x1} ${r.y1}V${r.y1 + r.h1}C${mid} ${r.y1 + r.h1} ${mid} ${r.y0 + r.h0} ${r.x0} ${r.y0 + r.h0}Z`} data-tip={tip(`${name.get(r.from)} → ${name.get(r.to)}`, number(r.value))} />
        })}
      </svg>
      <ul>
        {blocks.map((b) => {
          const look = mark.get(b.id)
          return (
            <li key={b.id} style={{ left: b.x, top: b.y, width: block, height: b.h }} data-tip={tip(b.name, number(b.value))}>
              {look && <Dot s={look} />}<span><Name text={b.name} /></span><strong>{number(b.value)}</strong>
            </li>
          )
        })}
      </ul>
    </TipArea>
  )
}

export type HeatRow = { id: string; name: string; cells: { id: string; title: string; value: number | null }[] }
/** Activity in a grid. A null is "not known", which is not the same as nothing. */
export function Heat({ rows, label, format, ends }: { rows: HeatRow[]; label: string; format: (v: number) => string; ends: [string, string] }) {
  const top = Math.max(1, ...rows.flatMap((r) => r.cells.map((c) => c.value ?? 0)))
  return (
    <TipArea className="plot heat" role="group" aria-label={label}>
      {rows.map((r) => (
        <div key={r.id} className="heatrow">
          <span className="m">{r.name}</span>
          {r.cells.map((c) => (
            <i key={c.id} data-none={c.value === null ? '' : undefined} style={c.value ? { background: `color-mix(in oklab,var(--g1) ${Math.round(28 + 72 * (c.value / top))}%,var(--ch-track))` } : undefined} data-tip={tip(c.title, c.value === null ? '—' : format(c.value))} />
          ))}
        </div>
      ))}
      <p className="heatends m"><span>{ends[0]}</span><span>{ends[1]}</span></p>
    </TipArea>
  )
}

export type Shape = 'small' | 'wide' | 'large'
/** The three layouts of a widget. They follow the real space, not the size that was picked. */
export const shapeOf = ({ w, h }: Size): Shape => (h >= 230 ? 'large' : w >= 420 ? 'wide' : 'small')

/** What the settings of one widget switch off or rename. Outside a widget it is empty. */
export const Look = createContext<{ off?: readonly WidgetPart[]; label?: string }>({})

/**
 * A widget body: one big number, a chart, and in the large layout a list. `dial` replaces the chart in the small
 * layout and takes the big number inside it.
 */
export function Frame({ value, label, note, tone, chart, dial, list, foot }: { value: ReactNode; label: string; note?: string; tone?: 'bad' | 'soon'; chart?: (shape: Shape, size: Size) => ReactNode; dial?: (number: string | undefined) => ReactNode; list?: ReactNode; foot?: ReactNode }) {
  const [ref, size] = useSize<HTMLDivElement>()
  const { off = [], label: own } = useContext(Look)
  const shape = shapeOf(size)
  const show = (part: WidgetPart) => !off.includes(part)
  const inside = shape === 'small' && !!dial && show('chart')
  const words = own || label
  return (
    <div className="frame" data-shape={shape} ref={ref}>
      {size.w > 0 && (
        <>
          <TipArea className="kpi-side">
            {show('value') && !inside && <strong className={tone ? `big ${tone}` : undefined}>{value}</strong>}
            {show('value') && <span className="m cut" data-tip={words}>{words}</span>}
            {note && show('note') && shape !== 'small' && <span className="m cut" data-tip={note}>{note}</span>}
            {foot && shape !== 'small' && <span className="kpi-foot">{foot}</span>}
          </TipArea>
          {chart && show('chart') && <div className="framechart">{inside ? dial(show('value') ? String(value) : undefined) : chart(shape, size)}</div>}
          {list && show('list') && shape === 'large' && <div className="framelist">{list}</div>}
        </>
      )}
    </div>
  )
}
