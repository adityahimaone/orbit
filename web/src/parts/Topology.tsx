import { useState, type CSSProperties } from 'react'
import { age, moduleName } from '../format'
import { t } from '../i18n'
import { useLive } from '../live'
import { entries } from '../nav'
import { arrange, links, neighbours, type EdgeKind, type TopoNode, type Topology as Graph } from '../topology'
import { Button } from '../ui/button'
import { Dot, Empty, ErrorState, Skeleton, Status } from '../ui/kit'
import { Scroll } from '../ui/scroll'

const ROW = 46
const KINDS: EdgeKind[] = ['runs', 'depends', 'syncs']
const nameOf = (n: TopoNode) => (n.kind === 'module' ? moduleName(n.name) : n.name)
const hrefOf = (n: TopoNode) => {
  if (n.kind !== 'module') return n.href
  const e = entries.find((x) => x.module === n.name)
  return e?.to ?? e?.children?.[0].to
}

/** A line between two rows. The three columns are 100 wide each, and a box leaves 6 free on both sides. */
function curve(from: [column: number, row: number], to: [column: number, row: number]) {
  const [a, b] = [from[1] * ROW + ROW / 2, to[1] * ROW + ROW / 2]
  // Two boxes in one column are joined by a loop to the side.
  if (from[0] === to[0]) { const x = from[0] * 100 + 94; return `M${x},${a} C${x + 8},${a} ${x + 8},${b} ${x},${b}` }
  const right = to[0] > from[0]
  const x1 = from[0] * 100 + (right ? 94 : 6), x2 = to[0] * 100 + (right ? 6 : 94), mid = (x1 + x2) / 2
  return `M${x1},${a} C${mid},${a} ${mid},${b} ${x2},${b}`
}

export default function Topology({ go }: { go: (to: string) => void }) {
  const { data, error } = useLive<Graph>('/api/topology')
  const [picked, setPicked] = useState('')
  if (!data) return error ? <ErrorState message={error} /> : <Skeleton rows={6} />
  if (!data.edges.some((e) => e.from !== 'service:orbit')) return <Empty>{t('topology.empty')}</Empty>

  const columns = arrange(data.nodes, data.edges)
  const at = new Map(columns.flatMap((list, c) => list.map((n, row) => [n.id, [c, row] as [number, number]])))
  const rows = Math.max(...columns.map((c) => c.length))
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
          {(['modules', 'services', 'hosts'] as const).map((k) => <span key={k}>{t(`topology.col.${k}`)}</span>)}
        </div>
        <div className="topo-map" data-picked={selected ? '' : undefined} style={{ '--rows': rows, '--row': `${ROW}px` } as CSSProperties}>
          <svg viewBox={`0 0 300 ${rows * ROW}`} preserveAspectRatio="none" aria-hidden="true">
            {data.edges.map((e) => {
              const from = at.get(e.from)!, to = at.get(e.to)!
              // A line that passes behind a whole column stays faint until one of its ends is picked.
              const far = Math.abs(from[0] - to[0]) > 1
              return <path key={`${e.from} ${e.to} ${e.kind}`} className={`${e.kind}${far ? ' far' : ''}${picked && (e.from === picked || e.to === picked) ? ' on' : ''}`} d={curve(from, to)} />
            })}
          </svg>
          {columns.map((list, c) => (
            <ul key={c} aria-label={t(`topology.col.${(['modules', 'services', 'hosts'] as const)[c]}`)}>
              {list.map((n) => (
                <li key={n.id}>
                  <Button type="button" className="topo-node" data-kind={n.kind} data-stale={n.stale || undefined} data-near={near.has(n.id) || undefined}
                    aria-pressed={picked === n.id} onClick={() => setPicked(picked === n.id ? '' : n.id)}>
                    {n.kind !== 'module' && <Dot s={n.mark} />}
                    <span>{nameOf(n)}</span>
                    <span className="sr">{`, ${t(`topology.kind.${n.kind}`)}${n.kind === 'module' ? '' : `, ${t(`status.${n.mark}`)}`}`}</span>
                  </Button>
                </li>
              ))}
            </ul>
          ))}
        </div>
      </Scroll>
      <div className="topo-detail" aria-live="polite">
        {selected ? (
          <>
            <div className="topo-title">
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
