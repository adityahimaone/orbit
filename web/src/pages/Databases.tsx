import { lazy, Suspense, useCallback, useState, type FormEvent, type ReactNode } from 'react'
import { send } from '../actions'
import type { PageProps } from '../App'
import { age, dateTime, fileSize, number, share, type Mark } from '../format'
import { daysUntilFull } from '../forecast'
import { locale, t, tx } from '../i18n'
import { useLive } from '../live'
import type { Db, DbDetail, DbStatements, DbView } from '../types'
import { Brand } from '../ui/brand'
import { Button } from '../ui/button'
import { Option } from '../ui/checkbox'
import { TextField } from '../ui/form'
import { Icon } from '../ui/icons'
import { Card, Confirm, Empty, Load, PageHeader, Segmented, Sources, Spark, Status } from '../ui/kit'
import { BackupNow, Backups, DeleteBackup, Migration } from '../parts/DbBackups'
import { NavLink } from '../ui/link'
import { Legend, Rows } from '../ui/plot'
import { ThresholdAreaChart } from '../ui/viz'

const DbAdd = lazy(() => import('../parts/DbAdd'))
const DbTables = lazy(() => import('../parts/DbTables'))

const providerName = (p: string) => tx(`db.provider.${p}`, p)
const kindName = (k: string) => tx(`db.kind.${k}`, k)
const size = (v: number | null) => (v === null ? '—' : fileSize(v))
const count = (v: number | null) => (v === null ? '—' : number(v))
const problemText = (p: Db['problems'][number]) => tx(`db.problem.${p.code}`, p.code, p.params)
const to = (id: string) => `/databases/${encodeURIComponent(id)}`

function health(d: Db): [Mark, string] {
  const worst = d.problems.find((p) => p.severity === 'danger') ?? d.problems.find((p) => p.severity === 'warn')
  if (worst) return [worst.severity === 'danger' ? 'danger' : 'warn', problemText(worst)]
  if (d.problems.some((p) => p.code === 'db_unused')) return ['off', t('db.unused')]
  return d.at && (d.bytes !== null || d.reads !== null || d.spark.length) ? ['ok', t('db.healthy')] : ['unknown', t('db.noData')]
}

function Allowances({ d }: { d: DbView }) {
  if (!d.allowances.length) return null
  return (
    <Card title={t('db.allowances')}>
      <ul className="budgets pad">
        {d.allowances.map((a) => {
          const pct = (a.used / a.limit) * 100
          const name = tx(`db.metric.${a.metric}`, a.metric)
          return (
            <li key={`${a.provider}${a.metric}`}>
              <p><span>{name} · {t(`db.per.${a.per}`)}</span><strong>{share(pct)}</strong></p>
              <div className={`budget ${pct >= 90 ? 'danger' : pct >= 70 ? 'warn' : 'ok'}`} role="meter" aria-label={name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round(pct))}>{pct > 0 && <i style={{ width: `${Math.min(100, pct)}%` }} />}</div>
              <p className="m">{a.metric.toLowerCase().endsWith('bytes') ? `${fileSize(a.used)} / ${fileSize(a.limit)}` : `${number(a.used)} / ${number(a.limit)}`}</p>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

function Node({ x, now, go, onTables }: { x: Db; now: number; go: PageProps['go']; onTables: (x: Db) => void }) {
  const [mark, label] = health(x)
  return (
    <li className="leaf">
      <div>
        <p><NavLink to={to(x.id)} go={go}>{x.name}</NavLink><span className="chip">{kindName(x.kind)}</span>{x.hidden && <span className="chip">{t('db.hidden')}</span>}</p>
        <p className="m">{[size(x.bytes), x.reads !== null && `${t('db.reads')} ${number(x.reads)}`, x.writes !== null && `${t('db.writes')} ${number(x.writes)}`, x.apps.join(', '), x.backup ? t('db.backup.of', { name: x.backup.name }) : x.at ? age(x.at, now) : ''].filter(Boolean).join(' · ')}</p>
        <Status s={x.backup ? (x.backup.readable === false ? 'danger' : 'ok') : mark} label={x.backup ? t(x.backup.readable === false ? 'db.backup.unreadable' : 'db.backup.ok') : label} />
      </div>
      <Spark points={x.spark.map((v, i) => [i, v])} label={`${x.name}, ${t('db.trend')}`} />
      <div className="row">
        {x.kind !== 'r2' && x.kind !== 'do' && <Button type="button" className="btn small" onClick={() => onTables(x)}>{t('db.tables.show')}</Button>}
        {x.copyable && <BackupNow db={x} />}
        {x.backup && <DeleteBackup backup={x.backup} />}
      </div>
    </li>
  )
}

function Branch({ name, list, children, closed }: { name: string; list: Db[]; children: ReactNode; closed?: boolean }) {
  const [open, setOpen] = useState(!closed)
  return (
    <li className="branch">
      <Button type="button" className="twig" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="right" size={14} />
        <strong><Brand name={name} mark />{name}</strong>
        <span className="m">{t('db.group', { count: list.length, size: fileSize(list.reduce((n, x) => n + (x.bytes ?? 0), 0)) })}</span>
      </Button>
      {open && <ul>{children}</ul>}
    </li>
  )
}

function Tree({ d, now, go }: { d: DbView; now: number; go: PageProps['go'] }) {
  const [hidden, setHidden] = useState(false)
  const [tables, setTables] = useState<Db | null>(null)
  const shown = d.databases.filter((x) => hidden || !x.hidden)
  const turso = (x: Db) => x.provider === 'turso' || x.kind === 'turso'
  const groups = [
    ['cloudflare', shown.filter((x) => x.provider === 'cloudflare')],
    ['turso', shown.filter(turso)],
    ['custom', shown.filter((x) => x.provider === 'custom' && !turso(x))],
  ] as const
  const node = (x: Db) => <Node key={x.id} x={x} now={now} go={go} onTables={setTables} />
  return (
    <Card title={t('nav.databases')} quiet>
      {d.databases.some((x) => x.hidden) && <div className="filters"><Option label={t('db.showHidden')} checked={hidden} onChange={setHidden} /></div>}
      <ul className="dbtree">
        {groups.map(([provider, list]) => {
          if (!list.length) return null
          const copies = list.filter((x) => x.backup)
          return (
            <Branch key={provider} name={providerName(provider)} list={list}>
              {list.filter((x) => !x.backup).map(node)}
              {copies.length > 0 && <Branch name={t('db.backup.title')} list={copies} closed>{copies.map(node)}</Branch>}
            </Branch>
          )
        })}
      </ul>
      {tables && <Suspense fallback={null}><DbTables db={tables} onClose={() => setTables(null)} /></Suspense>}
    </Card>
  )
}

function Overview({ d, go, onName }: { d: DbView; go: PageProps['go']; onName: () => void }) {
  const [now] = useState(Date.now)
  const primary = d.databases.filter((x) => !x.hidden && !x.backup)
  const sized = primary.filter((x) => x.bytes !== null && x.bytes > 0).sort((a, b) => (b.bytes ?? 0) - (a.bytes ?? 0))
  const tabled = !sized.length ? primary.filter((x) => (x.tables ?? 0) > 0).sort((a, b) => (b.tables ?? 0) - (a.tables ?? 0)) : []
  const barRows = (sized.length ? sized : tabled).map((x) => {
    const value = (sized.length ? x.bytes : x.tables) ?? 0
    return { id: x.id, name: x.name, value, text: sized.length ? fileSize(value) : number(value), open: () => go(to(x.id)) }
  })

  return (
    <>
      <Sources sources={d.sources} now={now} />
      {!d.turso && <p className="m">{t('db.setup.turso')}</p>}
      {!d.cloudflare && <p className="m">{t('db.setup.cloudflare')}</p>}
      {d.databases.some((x) => !x.named && !x.hidden) && <p className="m row">{t('db.unnamed')} <Button type="button" className="btn small" onClick={onName}>{t('db.nameThem')}</Button></p>}
      {barRows.length > 0 && (
        <Card title={t(sized.length ? 'db.viz.sizes' : 'db.tables.show')}>
          <div className="pageviz">
            <Rows rows={barRows} label={t(sized.length ? 'db.viz.sizesLabel' : 'db.viz.tablesLabel', { count: barRows.length })} mode="flow" limit={12} />
          </div>
        </Card>
      )}
      <Tree d={d} now={now} go={go} />
      <Backups d={d} now={now} />
      <Migration d={d} now={now} />
      <Allowances d={d} />
    </>
  )
}

function projectStorage(rows: { date: Date; bytes: number | null }[], horizonDays: number): { date: Date; value: number }[] {
  const valid = rows.filter((r): r is { date: Date; bytes: number } => typeof r.bytes === 'number')
  if (valid.length < 3) return []
  const recent = valid.slice(-14)
  const n = recent.length
  const xs = recent.map((r) => r.date.getTime() / 86_400_000)
  const xMean = xs.reduce((a, b) => a + b, 0) / n
  const yMean = recent.reduce((a, r) => a + r.bytes, 0) / n
  const denom = xs.reduce((a, x) => a + (x - xMean) ** 2, 0)
  if (!denom) return []
  const slope = recent.reduce((a, r, i) => a + (xs[i] - xMean) * (r.bytes - yMean), 0) / denom
  if (!(slope > 0)) return []
  const last = recent[n - 1]
  return [
    { date: last.date, value: last.bytes },
    ...Array.from({ length: horizonDays }, (_, i) => ({
      date: new Date(last.date.getTime() + (i + 1) * 86_400_000),
      value: Math.max(0, last.bytes + slope * (i + 1)),
    })),
  ]
}

function Statements({ id }: { id: string }) {
  const q = useLive<DbStatements>(`/api/m/databases/statements/${id}`)
  return (
    <Card title={t('db.one.statements')}>
      <Load q={q}>
        {({ statements, failed }) => (!statements.length ? <Empty>{t(failed ? 'db.one.statementsFailed' : 'db.one.noStatements')}</Empty> : (
          <ul className="list">
            {statements.map((s, i) => {
              const ratio = s.rowsReturned ? Math.round(s.rowsRead / s.rowsReturned) : null
              return (
                <li key={i}>
                  <div>
                    <p><code>{s.query}</code></p>
                    <p className="m">{t('db.one.read')}: {number(s.rowsRead)} · {t('db.one.written')}: {number(s.rowsWritten)}{ratio !== null && ` · ${t('db.one.returned')}: ${number(ratio)}`}</p>
                  </div>
                  {ratio !== null && ratio >= 100 && s.rowsRead > 10_000 && <span className="chip warn">{t('db.one.index')}</span>}
                </li>
              )
            })}
          </ul>
        ))}
      </Load>
    </Card>
  )
}

function About({ x, apps, go }: { x: Db; apps: string[]; go: PageProps['go'] }) {
  const [name, setName] = useState(x.name)
  const [removing, setRemoving] = useState(false)
  const put = (change: object) => send(`/api/m/databases/db/${x.id}`, 'PUT', change)
  const submit = (e: FormEvent) => { e.preventDefault(); void put({ name }) }
  return (
    <Card title={t('db.one.apps')}>
      <div className="pad">
        {!apps.length && <p className="m">{t('db.one.noApps')}</p>}
        {apps.map((a) => <Option key={a} label={a} checked={x.apps.includes(a)} onChange={(on) => put({ apps: on ? [...x.apps, a] : x.apps.filter((n) => n !== a) })} />)}
        {x.provider !== 'turso' && (
          <form onSubmit={submit}>
            <TextField label={t('db.one.rename')} value={name} onChange={setName} maxLength={64} />
            <div className="row end"><Button type="submit" className="btn small" disabled={name === x.name}>{t('db.one.saveName')}</Button></div>
          </form>
        )}
        <div className="row">
          <Button type="button" className="btn small" onClick={() => put({ hidden: !x.hidden })}>{t(x.hidden ? 'db.one.unhide' : 'db.one.hide')}</Button>
          {(x.provider === 'custom' || x.managed) && <Button type="button" className="btn small danger" onClick={() => setRemoving(true)}>{t('db.one.remove')}</Button>}
        </div>
      </div>
      {removing && <Confirm title={t('db.one.removeTitle', { name: x.name })} text={t('db.one.removeText')} action={t('db.one.remove')} onClose={() => setRemoving(false)} onYes={async () => { if (await send(`/api/m/databases/custom/${x.id}`, 'DELETE')) go('/databases') }} />}
    </Card>
  )
}

const latest = (view: DbView, id: string, now: number) => {
  const b = view.backups.find((x) => x.source === id && x.status === 'ok')
  return b ? t('db.move.last', { age: age(b.at, now), status: t(b.readable === false ? 'db.backup.unreadable' : 'db.backup.ok') }) : t('db.move.noBackup')
}

function One({ id, view, go }: { id: string; view: DbView; go: PageProps['go'] }) {
  const apps = view.apps
  const [tables, setTables] = useState(false)
  const [range, setRange] = useState<'7' | '30' | '365'>('30')
  const [now] = useState(Date.now)
  const formatDay = useCallback((d: Record<string, unknown>) => (d.date instanceof Date ? d.date.toLocaleDateString(locale(), { day: 'numeric', month: 'short', timeZone: 'UTC' }) : ''), [])
  const q = useLive<DbDetail>(`/api/m/databases/db/${id}?days=${range}`)
  return (
    <Load q={q} rows={6}>
      {({ database: x, days, limit, events }) => {
        const [mark, label] = health(x)
        // Only D1 has a size limit per database.
        const full = x.full ?? (x.kind === 'd1' ? daysUntilFull(days.filter((d) => d.bytes !== undefined).map((d) => [Date.parse(`${d.day}T00:00:00Z`) / 1000, (d.bytes! / 5e8) * 100])) : null)
        const trafficData: Record<string, unknown>[] = days.map((d) => ({ date: new Date(`${d.day}T00:00:00Z`), reads: d.reads ?? null, writes: d.writes ?? null }))
        const hasTraffic = trafficData.filter((d) => d.reads !== null || d.writes !== null).length >= 2
        const trafficSeries = x.kind === 'do'
          ? [{ key: 'reads', name: t('db.requests'), color: 'var(--g1)' }]
          : [
              { key: 'reads', name: t('db.one.read'), color: 'var(--g1)' },
              { key: 'writes', name: t('db.one.written'), color: 'var(--g1)' },
            ]
        const storageData = days.map((d) => ({ date: new Date(`${d.day}T00:00:00Z`), bytes: d.bytes ?? null }))
        const hasStorage = storageData.filter((d) => d.bytes !== null).length >= 2
        const storageProj = projectStorage(storageData, 14)
        const maxBytes = storageData.reduce((m, r) => (typeof r.bytes === 'number' ? Math.max(m, r.bytes) : m), 0)
        const storageThreshold = x.kind === 'd1' && maxBytes >= 2.5e8 ? { y1: 4e8, y2: 5e8 } : undefined
        const trafficNote = [
          limit.rowsRead && `${t('db.one.read')}: ${t('db.one.limit', { n: number(limit.rowsRead) })}`,
          x.kind !== 'do' && limit.rowsWritten && `${t('db.one.written')}: ${t('db.one.limit', { n: number(limit.rowsWritten) })}`,
        ].filter(Boolean).join(' · ') || undefined

        return (
          <>
            <Card title={x.name} actions={<Segmented label={t('db.one.range')} value={range} onChange={setRange} options={[['7', t('db.one.d7')], ['30', t('db.one.d30')], ['365', t('db.one.d365')]] as const} />}>
              <div className="pad">
                <p><Status s={mark} label={label} /></p>
                <p className="m">{[providerName(x.provider), kindName(x.kind), x.region && t('db.one.region', { region: x.region }), x.group && t('db.one.group', { group: x.group }), x.host, x.tables !== undefined && t('db.one.objects', { tables: x.tables, indexes: x.indexes ?? 0 }), x.ms !== undefined && t('db.one.latency', { n: x.ms })].filter(Boolean).join(' · ')}</p>
                <p className="m">{t('db.last')}: {x.at ? age(x.at, now) : '—'}{x.copyable && ` · ${latest(view, x.id, now)}`}</p>
                <div className="row">
                  {x.kind !== 'r2' && x.kind !== 'do' && <Button type="button" className="btn small" onClick={() => setTables(true)}>{t('db.tables.show')}</Button>}
                  {x.copyable && <BackupNow db={x} />}
                </div>
                {tables && <Suspense fallback={null}><DbTables db={x} onClose={() => setTables(false)} /></Suspense>}
                {x.problems.filter((p) => problemText(p) !== label).map((p) => <p key={p.code} className="warnink">{problemText(p)}</p>)}
              </div>
            </Card>
            {x.provider !== 'custom' && (
              <Card title={x.kind === 'do' ? t('db.requests') : t('db.one.traffic')} note={trafficNote}>
                {hasTraffic ? (
                  <div className="pageviz">
                    {/* A database reads far more rows than it writes: on one axis the writes would lie flat on the floor. */}
                    {trafficSeries.map((s) => (
                      <div key={s.key} className="pageviz-pane">
                        {trafficSeries.length > 1 && <p className="m">{s.name}</p>}
                        <ThresholdAreaChart
                          key={`${x.id}-${range}-${s.key}`}
                          data={trafficData}
                          series={[s]}
                          formatValue={number}
                          formatX={formatDay}
                          height={trafficSeries.length > 1 ? 160 : 240}
                          label={`${t('db.viz.trafficLabel', { name: x.name })}: ${s.name}`}
                        />
                      </div>
                    ))}
                  </div>
                ) : (
                  <Empty>{t('db.noData')}</Empty>
                )}
              </Card>
            )}
            {x.kind !== 'do' && (
              <Card title={t('db.one.storage')} note={[size(x.bytes), full !== null && full !== undefined && t('db.problem.db_full_soon', { days: full })].filter(Boolean).join(' · ')}>
                {hasStorage ? (
                  <div className="pageviz">
                    <ThresholdAreaChart
                      key={`${x.id}-${range}-storage`}
                      data={storageData}
                      series={[{ key: 'bytes', name: t('db.size'), color: 'var(--g1)' }]}
                      threshold={storageThreshold}
                      projection={storageProj.length >= 2 ? { data: storageProj, stroke: 'var(--g2)', showEndLabel: !storageThreshold, formatEndLabel: fileSize } : undefined}
                      formatValue={fileSize}
                      formatX={formatDay}
                      height={220}
                      label={t('db.viz.storageLabel', { name: x.name })}
                    />
                  </div>
                ) : (
                  <Empty>{t('db.noData')}</Empty>
                )}
              </Card>
            )}
            <div className="cols">
              <About key={x.id} x={x} apps={apps} go={go} />
              <Card title={t('db.one.events')}>
                {!events.length && <Empty>{t('db.one.noEvents')}</Empty>}
                <ul className="list">{events.map((e, i) => <li key={i}><span>{tx(`actions.${e.action.replaceAll('.', '_')}`, e.action)}</span><span className="m">{dateTime(e.at)}</span></li>)}</ul>
              </Card>
            </div>
            {(x.provider === 'turso' || x.kind === 'd1') && <Statements id={x.id} />}
          </>
        )
      }}
    </Load>
  )
}

export default function Databases({ url, go }: PageProps) {
  const q = useLive<DbView>('/api/m/databases/list')
  const id = decodeURIComponent(url.split('?')[0].split('/')[2] ?? '')
  const [adding, setAdding] = useState(false)
  return (
    <>
      <PageHeader title={t('nav.databases')} lead={t('db.lead')}>
        {id ? <NavLink className="btn" to="/databases" go={go}>{t('db.one.back')}</NavLink> : <Button type="button" className="primary" onClick={() => setAdding(true)}><Icon name="plus" size={14} /> {t('db.add.title')}</Button>}
      </PageHeader>
      <Load q={q} rows={6}>
        {(d) => (
          <>
            {id ? <One key={id} id={id} view={d} go={go} /> : <Overview d={d} go={go} onName={() => setAdding(true)} />}
            {adding && <Suspense fallback={null}><DbAdd d={d} onClose={() => setAdding(false)} /></Suspense>}
          </>
        )}
      </Load>
    </>
  )
}
