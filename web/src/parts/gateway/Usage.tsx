// What went through the gateway. Its charts are loaded only when this page is opened.
import { useState } from 'react'
import { age, date, dateTime, number, type SourceState } from '../../format'
import { type GatewayDay, type GatewayRequest, type GatewaySnapshot, type Total, totalsBy } from '../../gateway'
import { locale, t } from '../../i18n'
import { Card, Dot, Empty, Segmented, Sources, Status } from '../../ui/kit'
import { Picker } from '../../ui/picker'
import { Columns } from '../../ui/plot'
import * as Table from '../../ui/table'
import { ProviderMap } from './Map'
import { money } from './money'

type Props = { data: { now: number; source: SourceState; days: GatewayDay[] }; snapshot: GatewaySnapshot }
type By = 'provider' | 'model' | 'agent_key'
type Range = '1' | '7' | '30' | '60'

const compact = (v: number) => new Intl.NumberFormat(locale(), { notation: v >= 10_000 ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(v)
const dayOf = (now: number, back: number) => new Date((now - back * 86400) * 1000).toISOString().slice(0, 10)

function Overview({ data, snapshot }: Props) {
  const [range, setRange] = useState<Range>('7')
  const [by, setBy] = useState<By>('model')
  const days = Array.from({ length: Number(range) }, (_, i) => dayOf(data.now, Number(range) - 1 - i))
  // The gateway counts days on its own clock, which may be ahead of UTC.
  const rows = data.days.filter((d) => d.day >= days[0])
  for (const r of rows) if (!days.includes(r.day)) days.push(r.day)
  const sum = (k: 'requests' | 'errors' | 'cost_usd' | 'tokens_in' | 'tokens_out' | 'cache_read' | 'unpriced') => rows.reduce((n, d) => n + d[k], 0)
  const priced = sum('cost_usd') > 0
  const perDay = new Map(totalsBy(rows, (r) => r.day).map((d) => [d.name, d]))
  const value = (d?: Total) => (priced ? d?.cost : d?.requests) ?? 0
  const column = priced ? t('gateway.daily') : t('gateway.dailyRequests')
  const figures: [string, string, string?][] = [
    [t('gateway.requests'), compact(sum('requests'))], [t('gateway.tokensIn'), compact(sum('tokens_in')), 'in'], [t('gateway.cached'), compact(sum('cache_read')), 'cached'],
    [t('gateway.tokensOut'), compact(sum('tokens_out')), 'out'], [t('gateway.cost'), money(sum('cost_usd'))],
  ]
  const recent = (snapshot.recent ?? []).slice(0, 12)
  const traffic = new Map<string, number>()
  for (const r of rows) traffic.set(r.provider, (traffic.get(r.provider) ?? 0) + r.requests)
  return (
    <>
      <div className="gwbar end">
        <Segmented label={t('gateway.range')} value={range} onChange={setRange} options={[['1', t('gateway.today')], ['7', t('gateway.week')], ['30', t('gateway.month')], ['60', t('gateway.twoMonths')]]} />
      </div>
      <Sources sources={[data.source]} now={data.now} />
      <dl className="gwstats">
        {figures.map(([label, text, kind]) => <div key={label} className={kind}><dt className="m">{label}</dt><dd className="big num">{text}</dd></div>)}
      </dl>
      <p className="m">
        {t('gateway.estimate')} {t('gateway.errors')}: {compact(sum('errors'))}.{sum('unpriced') > 0 && ` ${t('gateway.unpriced', { count: sum('unpriced') })}`}
      </p>
      <div className="gwsplit">
        <Card title={t('gateway.providers')}>
          {!snapshot.providers.length ? <Empty>{t('gateway.add.none')}</Empty> : <ProviderMap snapshot={snapshot} requests={traffic} />}
        </Card>
        <Card title={t('gateway.recent')}>
          {!recent.length ? <Empty>{t('gateway.log.empty')}</Empty> : (
            <Table.Table label={t('gateway.recent')}>
              <Table.Head columns={[t('gateway.model'), { text: t('gateway.inOut'), num: true }, { text: t('gateway.when'), num: true }]} />
              <Table.Body>
                {recent.map((r, i) => (
                  <Table.Row key={i}>
                    <Table.RowHead><Dot s={r.status >= 400 ? 'warn' : 'ok'} /><span className="sr">{r.status}</span> {r.model}</Table.RowHead>
                    <Table.Cell className="num gwio"><span className="in">{compact(r.tokens_in)}↑</span> <span className="out">{compact(r.tokens_out)}↓</span></Table.Cell>
                    <Table.Cell className="num">{age(r.at, data.now * 1000)}</Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Table>
          )}
        </Card>
      </div>
      <Card title={t('gateway.traffic')} note={t('gateway.note')}>
        {!rows.length ? <Empty>{t('gateway.noTraffic')}</Empty> : range === '1' ? <Empty>{t('gateway.oneDay')}</Empty> : (
          <div className="pageviz">
            <Columns label={column} height={220} columns={days.map((d) => ({
              id: d, label: new Date(`${d}T00:00:00Z`).toLocaleDateString(locale(), { day: 'numeric', month: 'short', timeZone: 'UTC' }),
              title: `${date(d)}: ${priced ? money(value(perDay.get(d))) : number(value(perDay.get(d)))}`,
              parts: [{ id: 'value', name: column, value: value(perDay.get(d)), color: 'var(--g1)' }],
            }))} />
          </div>
        )}
      </Card>
      {rows.length > 0 && (
        <Card title={t('gateway.usageBy')} actions={<Segmented label={t('gateway.usageBy')} value={by} onChange={setBy} options={[['model', t('gateway.model')], ['agent_key', t('gateway.agentKey')], ['provider', t('gateway.provider')]]} />}>
          <Table.Table label={t('gateway.usageBy')}>
            <Table.Head columns={[t(by === 'agent_key' ? 'gateway.agentKey' : `gateway.${by}`), { text: t('gateway.requests'), num: true }, { text: t('gateway.errors'), num: true }, { text: t('gateway.tokens'), num: true }, { text: t('gateway.cost'), num: true }]} />
            <Table.Body>
              {totalsBy(rows, (r) => r[by]).map((r) => (
                <Table.Row key={r.name}>
                  <Table.RowHead>{r.name}</Table.RowHead>
                  <Table.Cell className="num">{compact(r.requests)}</Table.Cell>
                  <Table.Cell className="num">{compact(r.errors)}</Table.Cell>
                  <Table.Cell className="num">{compact(r.tokens)}</Table.Cell>
                  <Table.Cell className="num">{money(r.cost)}</Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Table>
        </Card>
      )}
    </>
  )
}

function Details({ data, snapshot }: Props) {
  const [show, setShow] = useState<'all' | 'errors'>('all')
  const [provider, setProvider] = useState('')
  const recent: GatewayRequest[] = snapshot.recent ?? []
  const rows = recent.filter((r) => (show === 'all' || r.status >= 400) && (!provider || r.provider === provider))
  const names = [...new Set(recent.map((r) => r.provider))]
  return (
    <Card title={t('gateway.tabs.details')} note={t('gateway.log.note')} actions={<Segmented label={t('gateway.log.show')} value={show} onChange={setShow} options={[['all', t('gateway.log.all')], ['errors', t('gateway.errors')]]} />}>
      <div className="toolbar">
        <Picker label={t('gateway.providerFilter')} hideLabel value={provider} options={[['', t('gateway.allProviders')] as const, ...names.map((n) => [n, n] as const)]} onChange={setProvider} />
        <Sources sources={[data.source]} now={data.now} />
      </div>
      {!rows.length ? <Empty>{t('gateway.log.empty')}</Empty> : (
        <Table.Table label={t('gateway.tabs.details')}>
          <Table.Head columns={[t('gateway.log.time'), t('gateway.agentKey'), t('gateway.model'), t('gateway.log.status'), { text: t('gateway.tokens'), num: true }, { text: t('gateway.cost'), num: true }, { text: t('gateway.log.first'), num: true }]} />
          <Table.Body>
            {rows.map((r, i) => (
              <Table.Row key={i}>
                <Table.RowHead>{dateTime(r.at)}</Table.RowHead>
                <Table.Cell>{r.agent_key}</Table.Cell>
                <Table.Cell>{r.provider}/{r.model}{r.attempts > 1 && <span className="m"> · {t('gateway.log.attempts', { n: r.attempts })}</span>}</Table.Cell>
                <Table.Cell><Status s={r.status >= 400 ? 'warn' : 'ok'} label={String(r.status)} /></Table.Cell>
                <Table.Cell className="num">{compact(r.tokens_in)} / {compact(r.tokens_out)}</Table.Cell>
                <Table.Cell className="num">{r.priced ? money(r.cost_usd) : '—'}</Table.Cell>
                <Table.Cell className="num">{t('gateway.log.ms', { n: number(r.ttfb_ms) })}</Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table.Table>
      )}
    </Card>
  )
}

export default function Usage(p: Props) {
  const [tab, setTab] = useState<'overview' | 'details'>('overview')
  return (
    <>
      <div className="row"><Segmented label={t('gateway.tabs.view')} value={tab} onChange={setTab} options={[['overview', t('gateway.tabs.overview')], ['details', t('gateway.tabs.details')]]} /></div>
      {tab === 'overview' ? <Overview {...p} /> : <Details {...p} />}
    </>
  )
}
