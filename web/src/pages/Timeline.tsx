import { useEffect, useRef, useState, type CSSProperties } from 'react'
import type { PageProps } from '../App'
import { dateTime, number } from '../format'
import { harnessColour, harnessName } from '../harness'
import { locale, t, tx } from '../i18n'
import { useLive } from '../live'
import { HarnessDot } from '../parts/HarnessTag'
import { at, rowsOf, short, span, zooms, type TimelineRow, type TimelineRun, type Zoom } from '../timeline'
import { Button } from '../ui/button'
import { Card, Empty, Load, PageHeader, Segmented } from '../ui/kit'

const ZOOMS = ['hours', 'days', 'weeks', 'fit'] as const
const TICKS = 6

function tick(time: number, [from, to]: [number, number]) {
  const d = new Date(time * 1000)
  return to - from > 2 * 86400 ? d.toLocaleDateString(locale(), { day: 'numeric', month: 'short' }) : d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })
}

function Chart({ runs, go }: { runs: TimelineRun[]; go: PageProps['go'] }) {
  const [now, setNow] = useState(() => Date.now() / 1000)
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now() / 1000), 30_000)
    return () => clearInterval(id)
  }, [])
  const [zoom, setZoom] = useState<Zoom>('fit')
  /** How far the shown span was moved back from now. */
  const [back, setBack] = useState(0)
  const [picked, setPicked] = useState<string | null>(null)
  const list = useRef<HTMLUListElement>(null)
  const rows = rowsOf(runs, now)
  const width = zoom === 'fit' ? 0 : zooms[zoom]
  const range = span(zoom, rows, now, now + width * 0.06 - back)
  const shown = rows.filter((r) => r.to >= range[0] && r.from <= range[1])
  const row = shown.find((r) => r.card === picked) ?? shown[shown.length - 1]
  const open = (r: TimelineRow) => go(`/kanban?b=${r.board_id}&c=${r.card}`)
  const pick = (i: number) => {
    const next = shown[Math.max(0, Math.min(shown.length - 1, i))]
    if (!next) return
    setPicked(next.card)
    list.current?.querySelector<HTMLElement>(`[data-row="${next.card}"]`)?.focus()
  }
  const zoomBy = (step: number) => { setZoom(ZOOMS[Math.max(0, Math.min(2, (zoom === 'fit' ? 1 : ZOOMS.indexOf(zoom)) + step))]); setBack(0) }
  const keys = (e: React.KeyboardEvent) => {
    const i = shown.findIndex((r) => r.card === row?.card)
    const act: Record<string, () => void> = {
      ArrowDown: () => pick(i + 1), ArrowUp: () => pick(i - 1),
      ArrowLeft: () => width && setBack(back + width / 4), ArrowRight: () => width && setBack(Math.max(0, back - width / 4)),
      '+': () => zoomBy(-1), '=': () => zoomBy(-1), '-': () => zoomBy(1), t: () => setBack(0),
    }
    const run = act[e.key]
    if (run) { e.preventDefault(); run() }
  }
  const place = (time: number) => ({ left: `${at(time, range)}%` })
  return (
    <>
      <div className="row tltools">
        <Segmented label={t('kanban.timeline.zoom')} value={zoom} options={ZOOMS.map((z) => [z, t(`kanban.timeline.${z}`)] as const)} onChange={(z) => { setZoom(z); setBack(0) }} />
        {!!width && (
          <>
            <Button type="button" className="btn small" onClick={() => setBack(back + width / 2)}>{t('kanban.timeline.earlier')}</Button>
            <Button type="button" className="btn small" disabled={!back} onClick={() => setBack(Math.max(0, back - width / 2))}>{t('kanban.timeline.later')}</Button>
            <Button type="button" className="btn small" disabled={!back} onClick={() => setBack(0)}>{t('kanban.timeline.now')}</Button>
          </>
        )}
      </div>
      {!shown.length ? <Card title={t('nav.timeline')}><Empty>{t('kanban.timeline.none')}</Empty></Card> : (
        <div className="tlgrid">
          <Card title={t('kanban.timeline.tasks')} note={t('kanban.timeline.keys')}>
            <div className="tlhead" aria-hidden="true"><span /><span className="tltrack">{Array.from({ length: TICKS }, (_, i) => <i key={i} style={{ left: `${(i / TICKS) * 100}%` }}>{tick(range[0] + ((range[1] - range[0]) * i) / TICKS, range)}</i>)}</span></div>
            <ul ref={list} className="tlrows" onKeyDown={keys}>
              {shown.map((r, i) => {
                const left = Math.max(0, at(r.from, range)), right = Math.min(100, at(r.to, range))
                return (
                  <li key={r.card} style={{ '--i': Math.min(i, 10), '--agent': harnessColour(r.harness) } as CSSProperties}>
                    <Button type="button" data-row={r.card} className="tlrow" aria-pressed={row?.card === r.card} onClick={() => setPicked(r.card)} onDoubleClick={() => open(r)}>
                      <span className="tlname"><b>{r.title}</b><span className="m"><HarnessDot id={r.harness} />{harnessName(r.harness)}</span></span>
                      <span className="tltrack">
                        <span className={`tlbar${r.live ? ' live' : ''}`} style={{ left: `${left}%`, width: `max(6px, ${Math.max(0, right - left)}%)` }}><i style={{ transform: `scaleX(${r.progress ?? 0})` }} /></span>
                        {r.milestones.filter((m) => m.at >= range[0] && m.at <= range[1]).map((m, j) => <i key={j} className={`tlmark ${m.kind}`} style={place(m.at)} />)}
                        {at(now, range) <= 100 && <i className="tlnow" style={place(now)} />}
                        <span className="tldur num" style={right > 85 ? { right: `${100 - left}%` } : { left: `${right}%` }}>{short(r.to - r.from)}</span>
                      </span>
                    </Button>
                  </li>
                )
              })}
            </ul>
          </Card>
          {row && (
            <Card title={row.title} note={`${harnessName(row.harness)} · ${row.board}`}>
              <dl className="tlfacts">
                <dt>{t('kanban.timeline.range')}</dt><dd>{dateTime(row.from)} – {row.live ? t('kanban.timeline.now') : dateTime(row.to)}</dd>
                <dt>{t('kanban.timeline.duration')}</dt><dd>{short(row.to - row.from)}</dd>
                <dt>{t('kanban.timeline.progress')}</dt><dd>{row.total ? t('kanban.face.step', { done: row.done, total: row.total }) : '—'}</dd>
                <dt>{t('kanban.timeline.status')}</dt><dd>{tx(`kanban.status.${row.status}`, row.status)}</dd>
                <dt>{t('kanban.timeline.runs')}</dt><dd>{number(row.runs)}</dd>
                {row.milestones.map((m, i) => <div key={i}><dt>{t(`kanban.timeline.${m.kind}`)}</dt><dd>{dateTime(m.at)}</dd></div>)}
              </dl>
              <div className="pad"><Button type="button" className="primary" onClick={() => open(row)}>{t('kanban.all.open')}</Button></div>
            </Card>
          )}
        </div>
      )}
    </>
  )
}

/** When each task was worked on. */
export default function Timeline({ go }: PageProps) {
  const q = useLive<{ runs: TimelineRun[] }>('/api/m/kanban/timeline')
  return (
    <>
      <PageHeader title={t('nav.timeline')} />
      <Load q={q}>{({ runs }) => <Chart runs={runs} go={go} />}</Load>
    </>
  )
}
