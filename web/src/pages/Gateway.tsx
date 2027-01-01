import { type ReactNode, useState } from 'react'
import type { PageProps } from '../App'
import { type Change, type GatewayDay, type GatewayRequest, type GatewaySnapshot, type Total, totalsBy } from '../gateway'
import { age, date, dateTime, number } from '../format'
import { gatewayBase } from '../gatewayBase'
import { type Key, locale, t } from '../i18n'
import { useLive } from '../live'
import type { Asked } from '../gateway-requests'
import { GatewayControl } from '../parts/GatewayControl'
import { GatewayRequests } from '../parts/GatewayRequests'
import { type Gateway, Setup } from '../parts/gateway/change'
import { Combos } from '../parts/gateway/Combos'
import { ProviderMap } from '../parts/gateway/Map'
import { Provider } from '../parts/gateway/Provider'
import { Providers } from '../parts/gateway/Providers'
import { Brand } from '../ui/brand'
import type { SourceState } from '../format'
import { Card, Dot, Empty, Load, PageHeader, Segmented, Sources, Status } from '../ui/kit'
import { Picker } from '../ui/picker'
import { Columns, Segments } from '../ui/plot'
import { Copy } from '../parts/Copy'
import * as Table from '../ui/table'

type Data = { now: number; source: SourceState; snapshot: GatewaySnapshot | null; days: GatewayDay[]; control: { keys: string[]; last: Change | null; requests?: Asked[] } }
type By = 'provider' | 'model' | 'agent_key'

const compact = (v: number) => new Intl.NumberFormat(locale(), { notation: v >= 10_000 ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(v)
const usd = (v: number) => new Intl.NumberFormat(locale(), { style: 'currency', currency: 'USD' }).format(v)
/** A cost above zero and below one cent is never shown as nothing. */
const money = (v: number) => (v > 0 && v < 0.01 ? `<${usd(0.01)}` : usd(v))
const dayOf = (now: number, back: number) => new Date((now - back * 86400) * 1000).toISOString().slice(0, 10)

type Props = { data: Data; snapshot: GatewaySnapshot }
type Range = '1' | '7' | '30' | '60'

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

function Usage(p: Props) {
  const [tab, setTab] = useState<'overview' | 'details'>('overview')
  return (
    <>
      <div className="row"><Segmented label={t('gateway.tabs.view')} value={tab} onChange={setTab} options={[['overview', t('gateway.tabs.overview')], ['details', t('gateway.tabs.details')]]} /></div>
      {tab === 'overview' ? <Overview {...p} /> : <Details {...p} />}
    </>
  )
}

function Quota({ data, snapshot }: Props) {
  // An old report can not say what is left now.
  const live = data.source.state === 'live'
  const balances = live ? snapshot.balances ?? [] : []
  const resting = live ? snapshot.cooling.filter((c) => c.until > data.now) : []
  const budgets = live ? snapshot.agent_keys.filter((k) => k.daily_budget_usd > 0) : []
  return (
    <>
      <Sources sources={[data.source]} now={data.now} />
      <Card title={t('gateway.quota.balances')}>
        {!balances.length ? <Empty>{t('gateway.quota.noBalance')}</Empty> : (
          <ul className="tiles">
            {balances.map((b) => (
              <li key={`${b.provider}|${b.key}|${b.currency}`} className="tile still">
                <strong>{b.provider}</strong>
                <span className="big num">{new Intl.NumberFormat(locale(), { style: 'currency', currency: b.currency }).format(b.remaining)}</span>
                <span className="m">{b.key}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title={t('gateway.quota.budgets')}>
        {!budgets.length ? <Empty>{t('gateway.quota.noBudgets')}</Empty> : (
          <ul className="list">
            {budgets.map((k) => (
              <li key={k.name}>
                <div>
                  <p>{k.name}</p>
                  <p className="m">{t('gateway.spent', { spent: money(k.spent_today_usd), budget: money(k.daily_budget_usd) })}</p>
                  <Segments label={k.name} format={money} parts={[
                    { id: 'spent', name: t('gateway.quota.spent'), value: Math.min(k.spent_today_usd, k.daily_budget_usd), color: k.spent_today_usd >= k.daily_budget_usd ? 'var(--wrn)' : 'var(--g1)' },
                    { id: 'left', name: t('gateway.quota.left'), value: Math.max(0, k.daily_budget_usd - k.spent_today_usd), color: 'var(--line)' },
                  ]} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title={t('gateway.quota.resting')}>
        {!resting.length ? <Empty>{t('gateway.quota.noResting')}</Empty> : (
          <ul className="list">
            {resting.map((c) => (
              <li key={`${c.provider}|${c.key}|${c.model}`}>
                <div>
                  <p>{[c.provider, c.key, c.model].filter(Boolean).join(', ')}</p>
                  <p className="m">{t(`gateway.reason.${c.reason.replaceAll(' ', '_') as 'key_rejected'}`)}, {t('gateway.until', { time: dateTime(c.until) })}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  )
}

function Endpoint({ data, snapshot }: Props) {
  const live = data.source.state === 'live'
  const down = new Set(snapshot.cooling.filter((c) => c.until > data.now).map((c) => c.provider))
  const on = snapshot.providers.filter((p) => !p.disabled)
  return (
    <Card title={t('gateway.endpoint.title')} note={t('gateway.endpoint.note')}>
      <div className="pad linksetup">
        <Sources sources={[data.source]} now={data.now} />
        <Copy label={t('gateway.endpoint.url')} text={`${gatewayBase()}/v1`} />
        {live && <p className="m">{t('gateway.endpoint.state', { ready: on.filter((p) => !down.has(p.name)).length, total: on.length })}</p>}
      </div>
    </Card>
  )
}

/** Names and commands are not words, so they are the same in every language. */
const cli = [
  { id: 'claude', brand: 'claude-code', name: 'Claude Code', command: (url: string) => `ORBIT_GATEWAY_KEY=ogw_... orbit-gateway connect claude -url ${url}` },
  { id: 'codex', brand: 'codex', name: 'Codex', command: (url: string) => `orbit-gateway connect codex -url ${url} -model coding` },
  { id: 'opencode', brand: 'opencode', name: 'OpenCode', command: (url: string) => `orbit-gateway connect opencode -url ${url} -model coding` },
] as const

function Tools() {
  return (
    <>
      <p className="m">{t('gateway.cli.note')}</p>
      {cli.map((c) => (
        <Card key={c.id} title={c.name} note={t(`gateway.cli.${c.id}`)} actions={<Brand app={c.brand} name={c.name} />}>
          <div className="pad linksetup"><Copy label={t('gateway.edit.run')} text={c.command(gatewayBase())} /></div>
        </Card>
      ))}
    </>
  )
}

type Sub = { label: Key; lead: Key; show: (p: Props & { go: (to: string) => void; id: string; gateway: Gateway }) => ReactNode; part?: 'keys' | 'saver' }
/** In the order of the menu of 9Router. */
const subs: Record<string, Sub> = {
  '': { label: 'nav.gwEndpoint', lead: 'gateway.lead.endpoint', show: (p) => <Endpoint {...p} />, part: 'keys' },
  providers: { label: 'nav.gwProviders', lead: 'gateway.lead.providers', show: ({ gateway, go, id }) => <>{id ? <Provider key={id} {...gateway} name={id} go={go} /> : <Providers {...gateway} go={go} />}<Setup snapshot={gateway.snapshot} /></> },
  combos: { label: 'nav.gwCombos', lead: 'gateway.lead.combos', show: ({ gateway }) => <><Combos {...gateway} /><Setup snapshot={gateway.snapshot} /></> },
  usage: { label: 'nav.gwUsage', lead: 'gateway.lead.usage', show: (p) => <Usage {...p} /> },
  quota: { label: 'nav.gwQuota', lead: 'gateway.lead.quota', show: (p) => <Quota {...p} /> },
  'token-saver': { label: 'nav.gwSaver', lead: 'gateway.lead.saver', show: () => null, part: 'saver' },
  'cli-tools': { label: 'nav.gwTools', lead: 'gateway.lead.tools', show: () => <Tools /> },
}

const decoded = (v: string) => { try { return decodeURIComponent(v) } catch { return v } }

export default function Gateway({ url, go }: PageProps) {
  const q = useLive<Data>('/api/m/gateway/list')
  const [, , page = '', id = ''] = url.split('?')[0].split('/')
  const sub = subs[page] ?? subs['']
  return (
    <>
      <PageHeader title={t(sub.label)} lead={t(sub.lead)} />
      <Load q={q}>
        {(data) => {
          if (!data.snapshot) return <Card><Empty>{t('gateway.empty')}</Empty></Card>
          const gateway = { snapshot: data.snapshot, control: data.control, now: data.now, live: data.source.state === 'live' }
          return (
            <>
              {!gateway.live && <p className="m">{t('gateway.stale')}</p>}
              <GatewayRequests asked={data.control.requests ?? []} {...gateway} />
              {sub.show({ data, snapshot: data.snapshot, go, id: decoded(id), gateway })}
              {sub.part && <GatewayControl part={sub.part} {...gateway} />}
            </>
          )
        }}
      </Load>
    </>
  )
}
