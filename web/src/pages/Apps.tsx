import { lazy, Suspense, useEffect, useState } from 'react'
import { send } from '../actions'
import type { PageProps } from '../App'
import { age, appMark, bytes, causeText, dateTime, duration, ms, number, percent, rank } from '../format'
import { locale, netWords, t } from '../i18n'
import { useLive } from '../live'
import type { AppMonitor, Apps as Data } from '../types'
import { Brand } from '../ui/brand'
import { Button } from '../ui/button'
import { Icon } from '../ui/icons'
import { Card, Empty, Load, PageHeader, Skeleton, Sources, Status } from '../ui/kit'
import { Strip } from '../ui/strip'
import * as Table from '../ui/table'
import { type Row as Bar, Rows, Segments } from '../ui/plot'
import { ThresholdAreaChart } from '../ui/viz'

const AppDetail = lazy(() => import('../parts/AppDetail'))
const AppPanel = lazy(() => import('../parts/AppPanel'))
const AppForm = lazy(() => import('../parts/AppForm'))

function headline(monitors: AppMonitor[]) {
  const on = monitors.filter((m) => m.state !== 'paused')
  const bad = on.filter((m) => m.state === 'down' || m.state === 'degraded').length
  const unknown = on.filter((m) => m.state === 'unknown').length
  if (!on.length) return t('apps.title')
  if (bad) return t('apps.someBad', { count: bad })
  if (unknown) return t('apps.someUnknown', { count: unknown })
  const paused = monitors.length - on.length
  return paused ? t('apps.upPaused', { up: on.length, count: paused }) : t('apps.allUp', { count: on.length })
}

function Row({ m, sources, now, details }: { m: AppMonitor; sources: Data['sources']; now: number; details: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <li className="app">
      <div>
        <Status s={appMark[m.state]} label={t(`apps.state.${m.state}`)} />
        <Button type="button" className="link" aria-expanded={open} onClick={() => setOpen(!open)}><Brand name={m.name} mark />{m.name}<Icon name="down" size={16} /></Button>
        {m.cause && <p className="m">{causeText(m.cause, m.detail)}</p>}
      </div>
      <Strip slots={m.recent} label={t('apps.stripRecent', { uptime: percent(m.uptime.pct), coverage: percent(m.uptime.coverage) })} />
      <dl>
        <dt>{t('apps.uptime90')}</dt><dd>{percent(m.uptime.pct)}</dd>
        <dt>{t('apps.p95')}</dt><dd>{ms(m.p95)}</dd>
        <dt>{t('apps.now')}</dt><dd>{ms(m.ms)}</dd>
      </dl>
      {open && (
        <div className="appmore">
          <Suspense fallback={<Skeleton rows={5} />}><AppPanel monitor={m} sources={sources} now={now} /></Suspense>
          <Button type="button" className="btn" onClick={details}>{t('apps.panel.details')}</Button>
        </div>
      )}
    </li>
  )
}

const inside = (state: 'ok' | 'bad' | 'unknown') => (state === 'ok' ? 'ok' : state === 'bad' ? 'danger' : 'unknown')

export default function Apps({ go, url }: PageProps) {
  const q = useLive<Data>('/api/m/apps/list')
  const [adding, setAdding] = useState(false)
  const [, setWords] = useState(0)
  useEffect(() => { void netWords().then(() => setWords((n) => n + 1)) }, [])
  const now = Date.now()
  const wanted = new URLSearchParams(url.split('?')[1]).get('a')
  const chosen = q.data?.monitors.find((m) => m.id === wanted)
  if (chosen) return <Suspense fallback={<Skeleton rows={6} />}><AppDetail key={chosen.id} monitor={chosen} sources={q.data!.sources} workers={q.data!.workers} now={now} back={() => go('/apps')} /></Suspense>

  return (
    <>
      <PageHeader title={q.data ? headline(q.data.monitors) : t('apps.title')} lead={t('apps.lead')}>
        <Button type="button" className="btn" onClick={() => send('/api/sources/probes/refresh', 'POST', undefined, t('apps.checked'))}><Icon name="sync" size={16} />{t('apps.checkNow')}</Button>
        <Button type="button" className="primary" onClick={() => setAdding(true)}><Icon name="plus" size={16} />{t('apps.add')}</Button>
      </PageHeader>
      <Load q={q} rows={8}>
        {({ monitors, units, timers, maintenance, sources, slow_ms }) => {
          const active = monitors.filter((m) => m.state !== 'paused')
          const count = (state: AppMonitor['state']) => active.filter((m) => m.state === state).length
          const states = [
            { id: 'down', name: t('apps.state.down'), value: count('down'), color: 'var(--dng)', mark: 'danger' as const },
            { id: 'degraded', name: t('apps.state.degraded'), value: count('degraded'), color: 'var(--wrn)', mark: 'warn' as const },
            { id: 'up', name: t('apps.state.up'), value: count('up'), color: 'var(--g1)' },
            { id: 'unknown', name: t('apps.state.unknown'), value: count('unknown'), color: 'var(--ch-muted)' },
          ]
          const slowest = active
            .filter((m) => m.ms !== null)
            .sort((a, b) => b.ms! - a.ms!)
            .map((m): Bar => ({
              id: m.id, name: m.name, value: m.ms!, text: ms(m.ms), open: () => go(`/apps?a=${m.id}`),
              mark: m.state === 'down' ? 'danger' : m.state === 'degraded' || m.ms! >= (m.slow_ms || slow_ms) ? 'warn' : undefined,
            }))

          const heavy = (value: (m: AppMonitor) => number | null | undefined, text: (v: number) => string) => monitors
            .filter((m) => value(m) != null)
            .sort((a, b) => value(b)! - value(a)!)
            .map((m): Bar => ({ id: m.id, name: m.name, value: value(m)!, text: text(value(m)!), open: () => go(`/apps?a=${m.id}`) }))
          const memory = heavy((m) => m.day?.mem, bytes)
          const cpu = heavy((m) => m.day?.cpu, (v) => `${number(Math.round(v * 10) / 10)}%`)

          const maxDays = monitors.reduce((acc, m) => Math.max(acc, m.days.length), 0)
          const dailySeries: { date: Date; uptime: number }[] = []
          for (let i = 0; i < maxDays; i++) {
            let good = 0
            let total = 0
            for (const m of monitors) {
              const slot = m.days[m.days.length - maxDays + i]
              if (!slot) continue
              good += slot[0]
              total += slot[0] + slot[1] + slot[2]
            }
            if (total > 0) {
              const dayMs = now - (maxDays - 1 - i) * 86_400_000
              dailySeries.push({ date: new Date(dayMs), uptime: Number(((good / total) * 100).toFixed(2)) })
            }
          }

          return (
            <>
              <Sources sources={sources} now={now} />
              {maintenance.map((w) => (
                <p key={w.id} className="note">
                  <span>{t('apps.maintenanceUntil', { name: w.monitor === '*' ? t('apps.allApps') : monitors.find((m) => m.id === w.monitor)?.name ?? w.monitor, date: dateTime(w.ends_at) })}</span>
                  <Button type="button" className="btn small" onClick={() => send(`/api/m/apps/maintenance/${w.id}`, 'DELETE', undefined, t('apps.maintenanceEnded'))}>{t('apps.endNow')}</Button>
                </p>
              ))}
              {monitors.length > 0 && (
                <Card title={t('net.viz.appsOverview')}>
                  <div className="pageviz">
                    <div className="pageviz-grid">
                      {active.length > 0 && (
                        <div className="pageviz-pane">
                          <p className="m">{t('net.viz.appsNow')}</p>
                          <Segments parts={states} label={t('net.viz.appsStates', { count: active.length })} />
                        </div>
                      )}
                      {slowest.length > 0 && (
                        <div className="pageviz-pane">
                          <p className="m">{t('net.viz.latencyMs')}</p>
                          <Rows rows={slowest} label={t('net.viz.appsLatency', { count: slowest.length })} mode="flow" limit={8} />
                        </div>
                      )}
                    </div>
                    {dailySeries.length >= 2 && <p className="m">{t('net.viz.uptimeAll')}</p>}
                    {dailySeries.length >= 2 && (
                      <ThresholdAreaChart
                        data={dailySeries}
                        series={[{ key: 'uptime', name: t('net.viz.uptimePct'), color: 'var(--g1)' }]}
                        // The chart leaves room above the line; a tick over 100% would name an uptime that cannot exist.
                        formatValue={(v) => (v > 100 ? '' : percent(v))}
                        formatX={(d) => (d.date instanceof Date ? d.date.toLocaleDateString(locale(), { day: 'numeric', month: 'short' }) : '')}
                        height={150}
                        label={t('net.viz.appsUptimeTrend', { count: monitors.length })}
                      />
                    )}
                  </div>
                </Card>
              )}
              {memory.length > 0 && (
                <Card title={t('apps.panel.heaviest')} note={t('apps.panel.heaviestNote')}>
                  <div className="pageviz">
                    <div className="pageviz-grid">
                      <div className="pageviz-pane"><p className="m">{t('apps.memory')}</p><Rows rows={memory} label={t('apps.memory')} mode="flow" limit={6} /></div>
                      {cpu.length > 0 && <div className="pageviz-pane"><p className="m">{t('apps.panel.cpu')}</p><Rows rows={cpu} label={t('apps.panel.cpu')} mode="flow" limit={6} /></div>}
                    </div>
                  </div>
                </Card>
              )}
              {!monitors.length && <Empty>{t('apps.empty')}</Empty>}
              {(['vps', 'cloudflare', 'other'] as const).map((g) => {
                const rows = monitors.filter((m) => m.grp === g).sort((a, b) => rank[appMark[a.state]] - rank[appMark[b.state]] || a.position - b.position)
                return rows.length > 0 && (
                  <Card key={g} title={t(`apps.groups.${g}`)} note={t('apps.stripNote')}>
                    <ul className="apps">{rows.map((m) => <Row key={m.id} m={m} sources={sources} now={now} details={() => go(`/apps?a=${m.id}`)} />)}</ul>
                  </Card>
                )
              })}
              <div className="cols">
                <Card title={t('apps.timers')} note={t('apps.timersNote')}>
                  {!timers.length ? <Empty>{t('apps.noTimers')}</Empty> : (
                    <Table.Table label={t('apps.timers')}>
                      <Table.Head columns={[t('common.name'), t('apps.colResult'), t('apps.colLast'), t('apps.colNext')]} />
                      <Table.Body>
                        {timers.map((x) => (
                          <Table.Row key={x.name}>
                            <Table.RowHead>{x.name}</Table.RowHead>
                            <Table.Cell><Status s={inside(x.state)} label={x.state === 'unknown' ? t('status.unknown') : x.active !== 'active' ? t('apps.timerOff') : x.state === 'ok' ? t('apps.succeeded') : x.result} /></Table.Cell>
                            <Table.Cell className="m">{x.last ? age(x.last, now) : '—'}</Table.Cell>
                            <Table.Cell className="m">{x.next && x.state !== 'unknown' ? dateTime(x.next) : '—'}</Table.Cell>
                          </Table.Row>
                        ))}
                      </Table.Body>
                    </Table.Table>
                  )}
                </Card>
                <Card title={t('apps.services')} note={t('apps.servicesNote')}>
                  {!units.length ? <Empty>{t('apps.noUnits')}</Empty> : (
                    <Table.Table label={t('apps.services')}>
                      <Table.Head columns={[t('common.name'), t('devices.colStatus'), t('apps.running'), { text: t('apps.memory'), num: true }]} />
                      <Table.Body>
                        {units.map((u) => (
                          <Table.Row key={u.name}>
                            <Table.RowHead>{u.name}</Table.RowHead>
                            <Table.Cell><Status s={inside(u.state)} label={u.state === 'unknown' ? t('status.unknown') : u.active} /></Table.Cell>
                            <Table.Cell className="m">{u.since && u.state === 'ok' ? duration(now / 1000 - u.since) : '—'}</Table.Cell>
                            <Table.Cell className="num">{u.state === 'unknown' ? '—' : bytes(u.memory)}</Table.Cell>
                          </Table.Row>
                        ))}
                      </Table.Body>
                    </Table.Table>
                  )}
                </Card>
              </div>
            </>
          )
        }}
      </Load>
      {adding && <Suspense fallback={null}><AppForm monitor={null} slow={q.data?.slow_ms} workers={q.data?.workers} onClose={() => setAdding(false)} /></Suspense>}
    </>
  )
}
