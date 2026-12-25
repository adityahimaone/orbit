import { lazy, Suspense, useCallback, useState, type FormEvent } from 'react'
import { send } from '../actions'
import type { PageProps } from '../App'
import { age, dateTime, fileSize, number, type Mark } from '../format'
import { daysUntilFull } from '../forecast'
import { locale, t, tx } from '../i18n'
import { useLive } from '../live'
import type { Db, DbDetail, DbStatements, DbView } from '../types'
import { Button } from '../ui/button'
import { Option } from '../ui/checkbox'
import { SecretField, TextArea, TextField } from '../ui/form'
import { Card, Confirm, Empty, Load, PageHeader, Segmented, Skeleton, Sources, Spark, Status } from '../ui/kit'
import { NavLink } from '../ui/link'
import { Picker } from '../ui/picker'
import * as Table from '../ui/table'

const TimeChart = lazy(() => import('../ui/charts'))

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
          const pct = Math.floor((a.used / a.limit) * 100)
          const name = tx(`db.metric.${a.metric}`, a.metric)
          return (
            <li key={`${a.provider}${a.metric}`}>
              <p><span>{name} · {t(`db.per.${a.per}`)}</span><strong>{pct}%</strong></p>
              <div className={`budget ${pct >= 90 ? 'danger' : pct >= 70 ? 'warn' : 'ok'}`} role="meter" aria-label={name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, pct)}><i style={{ width: `${Math.min(100, pct)}%` }} /></div>
              <p className="m">{a.metric.toLowerCase().endsWith('bytes') ? `${fileSize(a.used)} / ${fileSize(a.limit)}` : `${number(a.used)} / ${number(a.limit)}`}</p>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

function Adders({ d }: { d: DbView }) {
  const [text, setText] = useState('')
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [token, setToken] = useState('')
  const names = async (e: FormEvent) => {
    e.preventDefault()
    if (await send('/api/m/databases/names', 'POST', { text }, t('db.add.named'))) setText('')
  }
  const custom = async (e: FormEvent) => {
    e.preventDefault()
    if (await send('/api/m/databases/custom', 'POST', { name, url, token })) { setName(''); setUrl(''); setToken('') }
  }
  return (
    <div className="cols">
      <Card title={t('db.add.d1')} note={t('db.add.d1Note')}>
        <form className="pad" onSubmit={names}>
          <TextArea label={t('db.add.paste')} placeholder="" value={text} onChange={setText} rows={5} />
          <div className="row end"><Button type="submit" className="btn" disabled={!text.trim()}>{t('db.add.save')}</Button></div>
        </form>
      </Card>
      <Card title={t('db.add.custom')} note={t('db.add.customNote')}>
        {d.vault ? (
          <form className="pad" onSubmit={custom}>
            {d.statements.map((s) => <p key={s}><code>{s}</code></p>)}
            <p className="m">{t('db.add.tokenNote')}</p>
            <TextField label={t('db.add.name')} value={name} onChange={setName} maxLength={64} required />
            <TextField label={t('db.add.url')} value={url} onChange={setUrl} required />
            <SecretField label={t('db.add.token')} value={token} onChange={setToken} />
            <div className="row end"><Button type="submit" className="primary" disabled={!name || !url || !token}>{t('db.add.test')}</Button></div>
          </form>
        ) : <Empty>{t('db.add.vault')}</Empty>}
      </Card>
    </div>
  )
}

function Overview({ d, go }: { d: DbView; go: PageProps['go'] }) {
  const [now] = useState(Date.now)
  const [provider, setProvider] = useState('')
  const [sort, setSort] = useState<'name' | 'reads' | 'writes' | 'bytes'>('name')
  const [hidden, setHidden] = useState(false)
  const rows = d.databases
    .filter((x) => (hidden || !x.hidden) && (!provider || x.provider === provider))
    .sort((a, b) => (sort === 'name' ? 0 : (b[sort] ?? -1) - (a[sort] ?? -1)))
  const providers = [...new Set(d.databases.map((x) => x.provider))]
  return (
    <>
      <Sources sources={d.sources} now={now} />
      {!d.turso && <p className="m">{t('db.setup.turso')}</p>}
      {!d.cloudflare && <p className="m">{t('db.setup.cloudflare')}</p>}
      <Allowances d={d} />
      <Card title={t('nav.databases')} quiet>
        <div className="filters">
          <Picker label={t('db.filter')} value={provider} onChange={setProvider} options={[['', t('db.all')], ...providers.map((p) => [p, providerName(p)] as const)]} />
          <Picker label={t('db.sort')} value={sort} onChange={setSort} options={[['name', t('db.sortName')], ['reads', t('db.sortReads')], ['writes', t('db.sortWrites')], ['bytes', t('db.sortSize')]]} />
          {d.databases.some((x) => x.hidden) && <Option label={t('db.showHidden')} checked={hidden} onChange={setHidden} />}
        </div>
        {!rows.length ? <Empty>{t('db.none')}</Empty> : (
          <Table.Table label={t('nav.databases')}>
            <Table.Head columns={[t('db.name'), t('db.health'), t('db.usedBy'), { text: t('db.size'), num: true }, { text: t('db.reads'), num: true }, { text: t('db.writes'), num: true }, t('db.trend'), t('db.last')]} />
            <Table.Body>
              {rows.map((x) => {
                const [mark, label] = health(x)
                return (
                  <Table.Row key={x.id}>
                    <Table.RowHead><NavLink to={to(x.id)} go={go}>{x.name}</NavLink><span className="m block">{providerName(x.provider)} · {kindName(x.kind)}{x.hidden && ` · ${t('db.hidden')}`}</span></Table.RowHead>
                    <Table.Cell><Status s={mark} label={label} /></Table.Cell>
                    <Table.Cell>{x.apps.join(', ') || '—'}</Table.Cell>
                    <Table.Cell className="num">{size(x.bytes)}</Table.Cell>
                    <Table.Cell className="num">{count(x.reads)}</Table.Cell>
                    <Table.Cell className="num">{count(x.writes)}</Table.Cell>
                    <Table.Cell><Spark points={x.spark.map((v, i) => [i, v])} label={`${x.name}, ${t('db.trend')}`} /></Table.Cell>
                    <Table.Cell>{x.at ? age(x.at, now) : '—'}</Table.Cell>
                  </Table.Row>
                )
              })}
            </Table.Body>
          </Table.Table>
        )}
        <p className="m pad">{providers.map((p) => { const mine = d.databases.filter((x) => x.provider === p); return t('db.totals', { provider: providerName(p), count: mine.length, size: fileSize(mine.reduce((n, x) => n + (x.bytes ?? 0), 0)) }) }).join(' · ')}</p>
      </Card>
      <Adders d={d} />
    </>
  )
}

function Chart({ days, field, label, format }: { days: DbDetail['days']; field: 'reads' | 'writes' | 'bytes'; label: string; format: (v: number) => string }) {
  const tick = useCallback((at: number) => new Date(at * 1000).toLocaleDateString(locale(), { day: 'numeric', month: 'short', timeZone: 'UTC' }), [])
  const points = days.map((d) => ({ at: Date.parse(`${d.day}T00:00:00Z`) / 1000, value: d[field] ?? null }))
  if (points.filter((p) => p.value !== null).length < 2) return <Empty>{t('db.noData')}</Empty>
  return <Suspense fallback={<Skeleton rows={4} />}><TimeChart points={points} name={label} label={label} format={format} tick={tick} /></Suspense>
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
          {x.provider === 'custom' && <Button type="button" className="btn small" onClick={() => setRemoving(true)}>{t('db.one.remove')}</Button>}
        </div>
      </div>
      {removing && <Confirm title={t('db.one.removeTitle', { name: x.name })} text={t('db.one.removeText')} action={t('db.one.remove')} onClose={() => setRemoving(false)} onYes={async () => { if (await send(`/api/m/databases/custom/${x.id}`, 'DELETE')) go('/databases') }} />}
    </Card>
  )
}

function One({ id, apps, go }: { id: string; apps: string[]; go: PageProps['go'] }) {
  const [range, setRange] = useState<'7' | '30' | '365'>('30')
  const [now] = useState(Date.now)
  const q = useLive<DbDetail>(`/api/m/databases/db/${id}?days=${range}`)
  return (
    <Load q={q} rows={6}>
      {({ database: x, days, limit, events }) => {
        const [mark, label] = health(x)
        // Only D1 has a size limit per database.
        const full = x.full ?? (x.kind === 'd1' ? daysUntilFull(days.filter((d) => d.bytes !== undefined).map((d) => [Date.parse(`${d.day}T00:00:00Z`) / 1000, (d.bytes! / 5e8) * 100])) : null)
        return (
          <>
            <Card title={x.name} actions={<Segmented label={t('db.one.range')} value={range} onChange={setRange} options={[['7', t('db.one.d7')], ['30', t('db.one.d30')], ['365', t('db.one.d365')]] as const} />}>
              <div className="pad">
                <p><Status s={mark} label={label} /></p>
                <p className="m">{[providerName(x.provider), kindName(x.kind), x.region && t('db.one.region', { region: x.region }), x.group && t('db.one.group', { group: x.group }), x.host, x.tables !== undefined && t('db.one.objects', { tables: x.tables, indexes: x.indexes ?? 0 }), x.ms !== undefined && t('db.one.latency', { n: x.ms })].filter(Boolean).join(' · ')}</p>
                <p className="m">{t('db.last')}: {x.at ? age(x.at, now) : '—'} · {t('db.one.backup')}</p>
                {x.problems.filter((p) => problemText(p) !== label).map((p) => <p key={p.code} className="warnink">{problemText(p)}</p>)}
              </div>
            </Card>
            {x.provider !== 'custom' && (
              <div className="cols">
                <Card title={x.kind === 'do' ? t('db.requests') : t('db.one.read')} note={limit.rowsRead ? t('db.one.limit', { n: number(limit.rowsRead) }) : undefined}>
                  <Chart days={days} field="reads" label={x.kind === 'do' ? t('db.requests') : t('db.one.read')} format={number} />
                </Card>
                {x.kind !== 'do' && (
                  <Card title={t('db.one.written')} note={limit.rowsWritten ? t('db.one.limit', { n: number(limit.rowsWritten) }) : undefined}>
                    <Chart days={days} field="writes" label={t('db.one.written')} format={number} />
                  </Card>
                )}
              </div>
            )}
            {x.kind !== 'do' && (
              <Card title={t('db.one.storage')} note={[size(x.bytes), full !== null && full !== undefined && t('db.problem.db_full_soon', { days: full })].filter(Boolean).join(' · ')}>
                <Chart days={days} field="bytes" label={t('db.size')} format={fileSize} />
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
  return (
    <>
      <PageHeader title={t('nav.databases')} lead={t('db.lead')}>
        {id && <NavLink className="btn" to="/databases" go={go}>{t('db.one.back')}</NavLink>}
      </PageHeader>
      <Load q={q} rows={6}>{(d) => (id ? <One key={id} id={id} apps={d.apps} go={go} /> : <Overview d={d} go={go} />)}</Load>
    </>
  )
}
