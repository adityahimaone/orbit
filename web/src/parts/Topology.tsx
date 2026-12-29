import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { age, moduleName } from '../format'
import { t } from '../i18n'
import { useLive } from '../live'
import { entries } from '../nav'
import { Mark as Planet } from '../Logo'
import { arrange, initials, links, neighbours, type EdgeKind, type TopoNode, type Topology as Graph } from '../topology'
import { Brand, logoOf } from '../ui/brand'
import { Button } from '../ui/button'
import { Icon } from '../ui/icons'
import { Dot, Empty, ErrorState, Skeleton, Status } from '../ui/kit'
import { Scroll } from '../ui/scroll'
import { Tip } from '../ui/tooltip'

const ROW = 48
const COLS = ['modules', 'services', 'hosts'] as const
/** How many colours the boxes take turns with, see --topo-* in theme.css. */
const HUES = 10
const BEAM = 3.2
const KINDS: EdgeKind[] = ['runs', 'depends', 'syncs']
const nameOf = (n: TopoNode) => (n.kind === 'module' ? moduleName(n.name) : n.name)
const entryOf = (n: TopoNode) => entries.find((x) => x.module === n.name)
const hrefOf = (n: TopoNode) => {
  if (n.kind !== 'module') return n.href
  const e = entryOf(n)
  return e?.to ?? e?.children?.[0].to
}

/** A logo where there is one, else the icon of the thing, else two letters of its name. */
function Glyph({ n }: { n: TopoNode }) {
  if (n.kind === 'module') return <Icon name={entryOf(n)?.icon ?? 'plug'} size={18} />
  if (n.id === 'service:orbit') return <Planet size={20} />
  // A service of the owner's own may be named after somebody else's product, so it gets letters.
  const logo = n.kind === 'service' ? '' : logoOf(n.icon, n.name)
  if (logo) return <Brand app={logo} mark />
  if (n.id === 'account:typesafe') return <Icon name="jev" size={18} />
  if (n.kind === 'device') return <Icon name="dev" size={18} />
  return <span className="topo-letters" aria-hidden="true">{initials(n.name)}</span>
}

/** A curve between two centres. Two boxes in one column are joined by a loop to the side. */
function curve(a: [x: number, y: number], b: [x: number, y: number]) {
  if (a[0] === b[0]) return `M${a[0]},${a[1]} C${a[0] + 48},${a[1]} ${b[0] + 48},${b[1]} ${b[0]},${b[1]}`
  const mid = (a[0] + b[0]) / 2
  return `M${a[0]},${a[1]} C${mid},${a[1]} ${mid},${b[1]} ${b[0]},${b[1]}`
}

/** Nothing travels to or from what is off, down or read too long ago. */
const carries = (n: TopoNode) => !n.stale && n.mark !== 'off'

/** The width of an element, and whether any of it is on screen. */
function useShown() {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [seen, setSeen] = useState(true)
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  useEffect(() => { setEl(ref.current) })
  useEffect(() => {
    if (!el) return
    const size = new ResizeObserver(([e]) => setWidth(e.contentRect.width))
    const view = new IntersectionObserver(([e]) => setSeen(e.isIntersecting))
    size.observe(el)
    view.observe(el)
    return () => { size.disconnect(); view.disconnect() }
  }, [el])
  return { ref, width, seen }
}

// The moving light on each line follows Ballmac UI's Animated Beam (MIT), which is based on Magic UI's (MIT):
// a dash with a short bright head and a longer faint tail runs along the curve, here with CSS alone.
export default function Topology({ go }: { go: (to: string) => void }) {
  const { data, error } = useLive<Graph>('/api/topology')
  const [picked, setPicked] = useState('')
  const { ref, width, seen: onScreen } = useShown()
  if (!data) return error ? <ErrorState message={error} /> : <Skeleton rows={6} />
  if (!data.edges.some((e) => e.from !== 'service:orbit')) return <Empty>{t('topology.empty')}</Empty>

  const columns = arrange(data.nodes, data.edges)
  const height = Math.max(...columns.map((c) => c.length)) * ROW
  // Each column spreads over the whole height, so a box sits at the middle of its share.
  const at = new Map(columns.flatMap((list, c) => list.map((n, row) => [n.id, { column: c, xy: [((c + 0.5) * width) / 3, ((row + 0.5) * height) / list.length] as [number, number] }])))
  const byId = new Map(data.nodes.map((n) => [n.id, n]))
  const hue = new Map(columns.flat().map((n, i) => [n.id, `var(--topo-${i % HUES})`]))
  const selected = data.nodes.find((n) => n.id === picked)
  const near = new Set(selected ? [selected.id, ...neighbours(selected.id, data.edges)] : [])
  const now = Date.now()
  const seen = (n: TopoNode) => (n.at === undefined ? '' : `${age(n.at, now)}${n.stale ? ` (${t('source.stale')})` : ''}`)

  return (
    <div className="topo" onKeyDown={(e) => { if (e.key === 'Escape' && picked) { e.stopPropagation(); setPicked('') } }}>
      {error && <ErrorState message={error} stale />}
      {data.failed.length > 0 && <p className="banner">{t('topology.failed', { modules: data.failed.map(moduleName).join(', ') })}</p>}
      <Scroll label={t('topology.title')}>
        <div className="topo-heads" aria-hidden="true">
          {COLS.map((k) => <span key={k}>{t(`topology.col.${k}`)}</span>)}
        </div>
        <div ref={ref} className="topo-map" data-picked={selected ? '' : undefined} data-still={onScreen ? undefined : ''} style={{ height }}>
          <svg width={width} height={height} aria-hidden="true">
            {width > 0 && data.edges.map((e, i) => {
              const from = at.get(e.from)!, to = at.get(e.to)!
              const d = curve(from.xy, to.xy)
              const on = !!picked && (e.from === picked || e.to === picked)
              // A line that passes behind a whole column stays faint until one of its ends is picked.
              const far = Math.abs(from.column - to.column) > 1
              return (
                <g key={`${e.from} ${e.to} ${e.kind}`} className={`topo-edge${far ? ' far' : ''}${on ? ' on' : ''}`} style={{ '--hue': hue.get(e.from), '--wait': `-${((i * 0.73) % BEAM).toFixed(2)}s` } as CSSProperties}>
                  <path className={e.kind} d={d} />
                  {carries(byId.get(e.from)!) && carries(byId.get(e.to)!) && <><path className="beam tail" d={d} pathLength={1} /><path className="beam head" d={d} pathLength={1} /></>}
                </g>
              )
            })}
          </svg>
          {columns.map((list, c) => (
            <ul key={c} aria-label={t(`topology.col.${COLS[c]}`)}>
              {list.map((n) => {
                const about = n.kind === 'module' ? t('topology.kind.module') : `${t(`topology.kind.${n.kind}`)}, ${t(`status.${n.mark}`)}`
                return (
                  <li key={n.id}>
                    <Tip text={`${nameOf(n)} · ${about}`}>
                      <Button type="button" className="topo-node" data-kind={n.kind} data-stale={n.stale || undefined} data-near={near.has(n.id) || undefined}
                        aria-label={`${nameOf(n)}, ${about}`} aria-pressed={picked === n.id} style={{ '--hue': hue.get(n.id) } as CSSProperties} onClick={() => setPicked(picked === n.id ? '' : n.id)}>
                        <Glyph n={n} />
                        {n.kind !== 'module' && <Dot s={n.mark} />}
                      </Button>
                    </Tip>
                  </li>
                )
              })}
            </ul>
          ))}
        </div>
      </Scroll>
      <div className="topo-detail" aria-live="polite">
        {selected ? (
          <>
            <div className="topo-title">
              <span className="topo-mini" style={{ '--hue': hue.get(selected.id) } as CSSProperties}><Glyph n={selected} /></span>
              <strong>{nameOf(selected)}</strong>
              <span className="m">{t(`topology.kind.${selected.kind}`)}</span>
              {selected.kind !== 'module' && <Status s={selected.mark} label={t(`status.${selected.mark}`)} />}
              <span className="m">{seen(selected)}</span>
              <span className="grow" />
              {hrefOf(selected) && <Button type="button" className="btn small" onClick={() => go(hrefOf(selected)!)}>{t('topology.open')}</Button>}
              <Button type="button" className="btn small" onClick={() => setPicked('')}>{t('topology.clear')}</Button>
            </div>
            <ul>
              {links(selected.id, data).map((l) => (
                <li key={`${l.kind}${l.out}${l.node.id}`}>
                  <span className="m">{t(`topology.rel.${l.kind}.${l.out ? 'out' : 'in'}`)}</span>
                  <span className="topo-mini" style={{ '--hue': hue.get(l.node.id) } as CSSProperties}><Glyph n={l.node} /></span>
                  <Button type="button" className="link" onClick={() => setPicked(l.node.id)}>{nameOf(l.node)}</Button>
                  {l.node.kind !== 'module' && <Status s={l.node.mark} label={t(`status.${l.node.mark}`)} />}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="topo-legend m">
            {KINDS.map((k) => <span key={k}><svg width="22" height="6" aria-hidden="true"><path className={k} d="M1,3 H21" /></svg>{t(`topology.kind_edge.${k}`)}</span>)}
            <span>{t('topology.hint')}</span>
          </p>
        )}
      </div>
    </div>
  )
}
