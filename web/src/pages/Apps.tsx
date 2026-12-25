import { lazy, Suspense, useState } from 'react'
import { send } from '../actions'
import type { PageProps } from '../App'
import { age, appMark, bytes, causeText, dateTime, duration, ms, percent, rank } from '../format'
import { t } from '../i18n'
import { useLive } from '../live'
import type { AppMonitor, Apps as Data } from '../types'
import { Button } from '../ui/button'
import { Icon } from '../ui/icons'
import { Card, Empty, Load, PageHeader, Skeleton, Sources, Status } from '../ui/kit'
import { Strip } from '../ui/strip'
import * as Table from '../ui/table'

const AppDetail = lazy(() => import('../parts/AppDetail'))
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

function Row({ m, open }: { m: AppMonitor; open: () => void }) {
  return (
    <li className="app">
      <div>
        <Status s={appMark[m.state]} label={t(`apps.state.${m.state}`)} />
        <Button type="button" className="link" onClick={open}>{m.name}</Button>
        {m.cause && <p className="m">{causeText(m.cause, m.detail)}</p>}
      </div>
      <Strip slots={m.days} label={t('apps.stripDays', { uptime: percent(m.uptime.pct), coverage: percent(m.uptime.coverage) })} />
      <dl>
        <dt>{t('apps.uptime')}</dt><dd>{percent(m.uptime.pct)}</dd>
        <dt>{t('apps.p95')}</dt><dd>{ms(m.p95)}</dd>
        <dt>{t('apps.now')}</dt><dd>{ms(m.ms)}</dd>
      </dl>
    </li>
  )
}

const inside = (state: 'ok' | 'bad' | 'unknown') => (state === 'ok' ? 'ok' : state === 'bad' ? 'danger' : 'unknown')

export default function Apps({ go, url }: PageProps) {
  const q = useLive<Data>('/api/m/apps/list')
  const [adding, setAdding] = useState(false)
  const now = Date.now()
  const wanted = new URLSearchParams(url.split('?')[1]).get('a')
  const chosen = q.data?.monitors.find((m) => m.id === wanted)
  if (chosen) return <Suspense fallback={<Skeleton rows={6} />}><AppDetail key={chosen.id} monitor={chosen} now={now} back={() => go('/apps')} /></Suspense>

  return (
    <>
      <PageHeader title={q.data ? headline(q.data.monitors) : t('apps.title')} lead={t('apps.lead')}>
        <Button type="button" className="btn" onClick={() => send('/api/sources/probes/refresh', 'POST', undefined, t('apps.checked'))}><Icon name="sync" size={16} />{t('apps.checkNow')}</Button>
        <Button type="button" className="primary" onClick={() => setAdding(true)}><Icon name="plus" size={16} />{t('apps.add')}</Button>
      </PageHeader>
      <Load q={q} rows={8}>
        {({ monitors, units, timers, maintenance, sources }) => (
          <>
            <Sources sources={sources} now={now} />
            {maintenance.map((w) => (
              <p key={w.id} className="note">
                <span>{t('apps.maintenanceUntil', { name: w.monitor === '*' ? t('apps.allApps') : monitors.find((m) => m.id === w.monitor)?.name ?? w.monitor, date: dateTime(w.ends_at) })}</span>
                <Button type="button" className="btn small" onClick={() => send(`/api/m/apps/maintenance/${w.id}`, 'DELETE', undefined, t('apps.maintenanceEnded'))}>{t('apps.endNow')}</Button>
              </p>
            ))}
            {!monitors.length && <Empty>{t('apps.empty')}</Empty>}
            {(['vps', 'cloudflare', 'other'] as const).map((g) => {
              const rows = monitors.filter((m) => m.grp === g).sort((a, b) => rank[appMark[a.state]] - rank[appMark[b.state]] || a.position - b.position)
              return rows.length > 0 && (
                <Card key={g} title={t(`apps.groups.${g}`)} note={t('apps.stripNote')}>
                  <ul className="apps">{rows.map((m) => <Row key={m.id} m={m} open={() => go(`/apps?a=${m.id}`)} />)}</ul>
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
        )}
      </Load>
      {adding && <Suspense fallback={null}><AppForm monitor={null} slow={q.data?.slow_ms} onClose={() => setAdding(false)} /></Suspense>}
    </>
  )
}
