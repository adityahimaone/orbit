import { lazy, Suspense, useCallback, useState } from 'react'
import { age, causeText, date, dateTime, duration, fileSize, ms, number, percent, type SourceState } from '../format'
import { happenings } from '../happenings'
import { locale, t, tx } from '../i18n'
import { useLive } from '../live'
import type { AppEdge, AppMonitor, AppSeries, AppUsage, Incident } from '../types'
import { Button } from '../ui/button'
import { Empty, Load, Segmented, Skeleton, Sources } from '../ui/kit'

const TimeChart = lazy(() => import('../ui/charts'))
const RANGES = ['1h', '24h', '7d', '30d'] as const
type Range = (typeof RANGES)[number]
const SPAN: Record<Range, number> = { '1h': 3600, '24h': 86400, '7d': 7 * 86400, '30d': 30 * 86400 }

const rate = (v: number) => `${fileSize(Math.round(v))}/s`
const megabytes = (v: number) => `${number(Math.round(v / 2 ** 20))} MB`
const share = (v: number) => `${number(Math.round(v * 10) / 10)}%`
const millis = (v: number) => `${number(Math.round(v * 10) / 10)} ms`
const count = (v: number) => number(Math.round(v))

type Line = { at: number; value: number | null }
const pick = (rows: (number | null)[][] | null | undefined, i: number): Line[] => (rows ?? []).map((r) => ({ at: r[0]!, value: r[i] ?? null }))
const known = (l: Line[]) => l.some((p) => p.value !== null)

/** One small chart. A series without any value is left out instead of drawn empty. */
function Metric({ name, points, format, tick, app }: { name: string; points: Line[]; format: (v: number) => string; tick: (at: number) => string; app: string }) {
  if (!known(points)) return null
  const last = points.findLast((p) => p.value !== null)!.value!
  const top = Math.max(...points.map((p) => p.value ?? 0))
  const summary = t('apps.panel.nowPeak', { now: format(last), peak: format(top) })
  return (
    <figure className="appchart">
      <figcaption><strong>{name}</strong><span className="m">{summary}</span></figcaption>
      <Suspense fallback={<div className="bigchart"><Skeleton rows={3} /></div>}>
        <TimeChart points={points} name={name} label={`${app}, ${name}: ${summary}`} format={format} tick={tick} height={180} />
      </Suspense>
    </figure>
  )
}

function Health({ m, now }: { m: AppMonitor; now: number }) {
  const b = m.budget, d = m.day
  const items: [string, string, string?][] = []
  if (b) items.push([t('apps.panel.budget'), b.allowed - b.used >= 0 ? t('apps.panel.minutesLeft', { n: number(b.allowed - b.used) }) : t('apps.panel.minutesOver', { n: number(b.used - b.allowed) }), t('apps.panel.budgetNote', { target: percent(b.target) })])
  if (d?.mem != null) items.push([t('apps.memory'), megabytes(d.mem), t('apps.panel.peak', { value: megabytes(d.mem_max ?? d.mem) })])
  if (d?.cpu != null) items.push([t('apps.panel.cpu'), share(d.cpu), t('apps.panel.average24')])
  if (d) items.push([t('apps.restarts'), number(d.restarts), t('apps.panel.last24')])
  if (m.deployed_at) items.push([t('apps.panel.deploy'), age(Math.floor(Date.parse(m.deployed_at) / 1000), now)])
  if (m.cert_expires) items.push([t('apps.panel.cert'), t('apps.panel.daysLeft', { count: Math.max(0, Math.floor((m.cert_expires - now / 1000) / 86400)) }), date(new Date(m.cert_expires * 1000).toISOString())])
  if (!items.length) return null
  return <ul className="stats">{items.map(([name, value, note]) => <li key={name}><span className="m">{name}</span><strong>{value}</strong>{note && <span className="m">{note}</span>}</li>)}</ul>
}

/** Response time, what the service used on the VPS, what Cloudflare saw, and what happened. */
export default function AppPanel({ monitor: m, sources, now, response = true }: { monitor: AppMonitor; sources: SourceState[]; now: number; response?: boolean }) {
  const [range, setRange] = useState<Range>('24h')
  const [vps, setVps] = useState(false)
  const series = useLive<AppSeries>(`/api/m/apps/${m.id}/series?range=${range}`)
  const usage = useLive<AppUsage>(`/api/m/apps/${m.id}/usage?range=${range}`)
  const edge = useLive<AppEdge>(`/api/m/apps/${m.id}/cloudflare?range=${range}`)
  const past = useLive<{ incidents: Incident[] }>(`/api/m/apps/${m.id}/incidents`)
  const short = range === '1h' || range === '24h'
  const tick = useCallback((at: number) => new Date(at * 1000).toLocaleString(locale(), short ? { hour: '2-digit', minute: '2-digit' } : range === '7d' ? { weekday: 'short', hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short' }), [short, range])
  const chart = (name: string, points: Line[], format: (v: number) => string) => <Metric key={name} app={m.name} name={name} points={points} format={format} tick={tick} />

  const u = usage.data, e = edge.data
  const services = sources.filter((s) => s.source === 'services')
  const restarts = (u?.points ?? []).filter((p) => (p[7] ?? 0) > 0).map((p) => p[0]!)
  const list = happenings((past.data?.incidents ?? []).map((i) => i.opened_at), restarts, e?.deploys ?? [], now / 1000 - SPAN[range])

  return (
    <div className="apppanel">
      <div className="row between">
        {m.unit && services.length > 0 ? <Sources sources={services} now={now} /> : <span />}
        <Segmented label={t('apps.range')} value={range} onChange={setRange} options={RANGES.map((r) => [r, t(`apps.ranges.${r}`)] as const)} />
      </div>
      <Health m={m} now={now} />
      <div className="appcharts">
        {response && chart(t('apps.responseTime'), (series.data?.points ?? []).map((p) => ({ at: p[0], value: p[1] })), ms)}
        {m.unit && u && [
          chart(t('apps.panel.cpu'), pick(u.points, 1), share),
          chart(t('apps.memory'), pick(u.points, 2), megabytes),
          chart(t('apps.panel.netIn'), pick(u.points, 5), rate),
          chart(t('apps.panel.netOut'), pick(u.points, 6), rate),
          chart(t('apps.panel.disk'), pick(u.points, 4), rate),
          chart(t('apps.panel.tasks'), pick(u.points, 3), count),
        ]}
        {e && [
          chart(t('apps.panel.requests'), pick(e.worker, 1), count),
          chart(t('apps.panel.errors'), pick(e.worker, 2), count),
          chart(t('apps.panel.cpuTime50'), pick(e.worker, 3), millis),
          chart(t('apps.panel.cpuTime99'), pick(e.worker, 4), millis),
          chart(t('apps.panel.zoneRequests'), pick(e.traffic, 1), count),
          chart(t('apps.panel.zoneBytes'), pick(e.traffic, 3), fileSize),
        ]}
      </div>
      {!usage.data && !usage.error && <Skeleton rows={3} />}
      {usage.error && <p className="note">{t('apps.panel.usageFailed')}</p>}
      {u && m.unit && !known(pick(u.points, 2)) && <p className="note">{t('apps.panel.noUsage', { unit: m.unit })}</p>}
      {u && m.unit && known(pick(u.points, 2)) && !known(pick(u.points, 1)) && <p className="note">{t('apps.panel.memoryOnly')}</p>}
      {u && !m.unit && m.grp === 'vps' && <p className="note">{t('apps.panel.noUnit')}</p>}
      {u && known(pick(u.host, 1)) && (
        <>
          <Button type="button" className="btn small appvps" aria-expanded={vps} onClick={() => setVps(!vps)}>{t('apps.panel.wholeVps')}</Button>
          {vps && <div className="appcharts">{chart(t('apps.panel.vpsCpu'), pick(u.host, 1), share)}{chart(t('apps.panel.vpsMemory'), pick(u.host, 2), megabytes)}</div>}
        </>
      )}
      {edge.error && <p className="note">{t('apps.panel.edgeFailed')}</p>}
      {e && Object.entries(e.errors).map(([part, why]) => <p key={part} className="note">{t('apps.panel.partFailed', { part: tx(`apps.panel.parts.${part}`, part), why })}</p>)}
      {e && !e.configured && (m.script || m.grp === 'cloudflare') && <p className="note">{t('apps.panel.noToken')}</p>}
      {e && !m.script && m.grp === 'cloudflare' && <p className="note">{t('apps.panel.noScript')}</p>}
      <section className="apphappened">
        <h3>{t('apps.panel.happened')}</h3>
        <p className="m">{t('apps.panel.happenedNote')}</p>
        <Load q={past}>
          {() => !list.length ? <Empty>{t('apps.panel.nothing')}</Empty> : (
            <ul className="list">
              {list.slice(0, 12).map((h) => {
                const incident = h.kind === 'incident' ? past.data!.incidents.find((i) => i.opened_at === h.at) : undefined
                return (
                  <li key={`${h.kind}:${h.at}`}>
                    <div>
                      <strong>{t(`apps.panel.kind.${h.kind}`)}</strong>
                      {incident && <p className="m">{causeText(incident.cause, incident.detail)}</p>}
                      {h.after && <p className="m">{t(`apps.panel.after.${h.after.kind}`, { time: duration(h.after.seconds) })}</p>}
                    </div>
                    <span className="m">{dateTime(h.at)}</span>
                  </li>
                )
              })}
            </ul>
          )}
        </Load>
      </section>
    </div>
  )
}
