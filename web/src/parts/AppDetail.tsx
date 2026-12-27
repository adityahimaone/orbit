import { lazy, Suspense, useCallback, useMemo, useState } from 'react'
import { send } from '../actions'
import { appMark, bytes, causeText, dateTime, duration, ms, percent } from '../format'
import { locale, t } from '../i18n'
import { useLive } from '../live'
import type { SourceState } from '../format'
import type { AppMonitor, AppSeries, Incident } from '../types'
import { Button } from '../ui/button'
import { Icon } from '../ui/icons'
import { Card, Confirm, Empty, Load, PageHeader, Segmented, Skeleton, Status } from '../ui/kit'
import { ExtLink } from '../ui/link'
import { Strip } from '../ui/strip'
import * as Table from '../ui/table'
import AppForm from './AppForm'
import AppPanel from './AppPanel'

const TimeChart = lazy(() => import('../ui/charts'))
const RANGES = ['1h', '24h', '7d', '30d', '90d'] as const
type Range = (typeof RANGES)[number]

function History({ monitor }: { monitor: AppMonitor }) {
  const [range, setRange] = useState<Range>('24h')
  const [table, setTable] = useState(false)
  const q = useLive<AppSeries>(`/api/m/apps/${monitor.id}/series?range=${range}`)
  const short = range === '1h' || range === '24h'
  const tick = useCallback((at: number) => new Date(at * 1000).toLocaleString(locale(), short ? { hour: '2-digit', minute: '2-digit' } : range === '7d' ? { weekday: 'short', hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short' }), [short, range])
  const points = useMemo(() => q.data?.points.map(([at, value]) => ({ at, value })) ?? [], [q.data])
  return (
    <Card
      title={t('apps.responseTime')} note={t('apps.responseNote')}
      actions={
        <div className="row">
          <Segmented label={t('apps.range')} value={range} onChange={setRange} options={RANGES.map((r) => [r, t(`apps.ranges.${r}`)] as const)} />
          <Button type="button" className="btn small" aria-pressed={table} onClick={() => setTable(!table)}>{table ? t('apps.showChart') : t('apps.showTable')}</Button>
        </div>
      }
    >
      <Load q={q} rows={5}>
        {(s) => {
          const measured = s.points.filter((p) => p[2] + p[3] + p[4] + p[5])
          const summary = s.pct === null ? t('apps.noChecks') : t('apps.summary', { avg: ms(s.avg), p95: ms(s.p95), uptime: percent(s.pct), coverage: percent(s.coverage) })
          return (
            <>
              <p className="m summary">{summary}</p>
              {!measured.length ? <Empty>{t('apps.noHistory')}</Empty> : table ? (
                <div className="tall">
                  <Table.Table label={t('apps.responseTime')}>
                    <Table.Head columns={[t('logs.time'), { text: t('apps.colMs'), num: true }, { text: t('apps.state.up'), num: true }, { text: t('apps.state.degraded'), num: true }, { text: t('apps.state.down'), num: true }]} />
                    <Table.Body>
                      {measured.toReversed().map((p) => (
                        <Table.Row key={p[0]}>
                          <Table.RowHead>{dateTime(p[0])}</Table.RowHead>
                          <Table.Cell className="num">{ms(p[1])}</Table.Cell>
                          <Table.Cell className="num">{p[2]}</Table.Cell>
                          <Table.Cell className="num">{p[3]}</Table.Cell>
                          <Table.Cell className="num">{p[4]}</Table.Cell>
                        </Table.Row>
                      ))}
                    </Table.Body>
                  </Table.Table>
                </div>
              ) : (
                <>
                  <Suspense fallback={<div className="bigchart"><Skeleton rows={4} /></div>}>
                    <TimeChart key={range} points={points} name={t('apps.responseTime')} label={`${t('apps.chartLabel', { name: monitor.name })} ${summary}`} format={ms} tick={tick} />
                  </Suspense>
                  <div className="understrip"><Strip slots={s.points.map((p) => (p[2] + p[3] + p[4] ? [p[2], p[3], p[4]] as const : null))} label={t('apps.stripLabel', { uptime: percent(s.pct), coverage: percent(s.coverage) })} /></div>
                </>
              )}
            </>
          )
        }}
      </Load>
    </Card>
  )
}

function Incidents({ monitor, now }: { monitor: AppMonitor; now: number }) {
  const q = useLive<{ incidents: Incident[] }>(`/api/m/apps/${monitor.id}/incidents`)
  return (
    <Card title={t('apps.incidents')} note={t('apps.incidentsNote')}>
      <Load q={q}>
        {({ incidents }) => !incidents.length ? <Empty>{t('apps.noIncidents')}</Empty> : (
          <ul className="list">
            {incidents.map((i) => (
              <li key={i.id}>
                <div>
                  <Status s={i.closed_at ? 'ok' : appMark[i.state]} label={i.closed_at ? t('apps.closed', { state: t(`apps.state.${i.state}`) }) : t(`apps.state.${i.state}`)} />
                  <p className="m">{causeText(i.cause, i.detail)}</p>
                </div>
                <span className="m">{dateTime(i.opened_at)} · {duration((i.closed_at ?? now / 1000) - i.opened_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </Load>
    </Card>
  )
}

export default function AppDetail({ monitor: m, sources, workers, now, back }: { monitor: AppMonitor; sources: SourceState[]; workers: string[]; now: number; back: () => void }) {
  const [editing, setEditing] = useState(false)
  const [removing, setRemoving] = useState(false)
  const pause = () => send(`/api/m/apps/monitors/${m.id}`, 'PUT', { ...m, enabled: !m.enabled }, m.enabled ? t('apps.pausedToast') : t('apps.resumedToast'))
  return (
    <>
      <Button type="button" className="link back" onClick={back}><Icon name="left" size={16} />{t('apps.back')}</Button>
      <PageHeader title={m.name} lead={<><Status s={appMark[m.state]} label={t(`apps.state.${m.state}`)} />{m.since > 0 && ` · ${t('apps.since', { duration: duration(now / 1000 - m.since) })}`}</>}>
        <ExtLink className="btn aslink" href={new URL(m.url).origin}>{t('apps.openApp')}</ExtLink>
        <Button type="button" className="btn" onClick={() => setEditing(true)}>{t('common.edit')}</Button>
        <Button type="button" className="btn" onClick={pause}>{m.enabled ? t('apps.pause') : t('apps.resume')}</Button>
        {m.enabled && m.cause !== 'maintenance' && <Button type="button" className="btn" onClick={() => send('/api/m/apps/maintenance', 'POST', { monitor: m.id, minutes: 60 }, t('apps.maintenanceStarted'))}>{t('apps.maintenanceHour')}</Button>}
        <Button type="button" className="btn danger" onClick={() => setRemoving(true)}>{t('common.delete')}</Button>
      </PageHeader>
      {m.cause && <p className={`fault ${m.state}`} role="status">{causeText(m.cause, m.detail)}</p>}
      <History monitor={m} />
      <Card title={t('apps.panel.title')}><div className="appframe"><AppPanel monitor={m} sources={sources} now={now} response={false} /></div></Card>
      <div className="cols">
        <Incidents monitor={m} now={now} />
        <Card title={t('apps.twoViews')} note={t('apps.twoViewsNote')}>
          <dl>
            <dt>{t('apps.outside')}</dt><dd><code>{m.url}</code></dd>
            <dt>{t('apps.lastAnswer')}</dt><dd>{m.at ? `${ms(m.ms)} · ${dateTime(m.at)}` : '—'}</dd>
            {m.fails > 0 && m.state !== 'down' && <><dt>{t('apps.failing')}</dt><dd>{t('apps.failingOf', { count: m.fails, limit: m.fail_after })}</dd></>}
            <dt>{t('apps.insideView')}</dt><dd>{m.inside ? <Status s={m.inside.state === 'ok' ? 'ok' : m.inside.state === 'bad' ? 'danger' : 'unknown'} label={m.inside.state === 'unknown' ? t('status.unknown') : `${m.inside.active} (${m.inside.sub})`} /> : m.unit ? t('apps.noAgent') : t('apps.notOnVps')}</dd>
            {m.unit && <><dt>{t('apps.unitName')}</dt><dd><code>{m.unit}</code></dd></>}
            {m.inside && m.inside.state !== 'unknown' && (
              <>
                <dt>{t('apps.running')}</dt><dd>{m.inside.since && m.inside.state === 'ok' ? duration(now / 1000 - m.inside.since) : '—'}</dd>
                <dt>{t('apps.memory')}</dt><dd>{bytes(m.inside.memory)}</dd>
                <dt>{t('apps.restarts')}</dt><dd>{m.inside.restarts ?? '—'}</dd>
              </>
            )}
          </dl>
        </Card>
      </div>
      {editing && <AppForm monitor={m} workers={workers} onClose={() => setEditing(false)} />}
      {removing && <Confirm title={t('apps.removeTitle', { name: m.name })} text={t('apps.removeText')} action={t('common.delete')} onClose={() => setRemoving(false)} onYes={async () => { if (await send(`/api/m/apps/monitors/${m.id}`, 'DELETE', undefined, t('apps.removed'))) back() }} />}
    </>
  )
}
