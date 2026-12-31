import { type ReactNode, useState } from 'react'
import type { PageProps } from '../App'
import { type Change, type GatewayDay, type GatewaySnapshot, strategies, type Total, totalsBy } from '../gateway'
import { date, dateTime, number } from '../format'
import { type Key, locale, t } from '../i18n'
import { useLive } from '../live'
import { GatewayControl } from '../parts/GatewayControl'
import type { SourceState } from '../format'
import { Card, Empty, Load, PageHeader, Segmented, Sources, Status } from '../ui/kit'
import { Columns } from '../ui/plot'
import { Copy } from '../parts/Copy'
import * as Table from '../ui/table'

type Data = { now: number; source: SourceState; snapshot: GatewaySnapshot | null; days: GatewayDay[]; control: { keys: string[]; last: Change | null } }
type By = 'provider' | 'model' | 'agent_key'

const compact = (v: number) => new Intl.NumberFormat(locale(), { notation: v >= 10_000 ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(v)
const usd = (v: number) => new Intl.NumberFormat(locale(), { style: 'currency', currency: 'USD' }).format(v)
/** A cost above zero and below one cent is never shown as nothing. */
const money = (v: number) => (v > 0 && v < 0.01 ? `<${usd(0.01)}` : usd(v))
const dayOf = (now: number, back: number) => new Date((now - back * 86400) * 1000).toISOString().slice(0, 10)

function Traffic({ data }: { data: Data }) {
  const [range, setRange] = useState<'7' | '30'>('7')
  const [by, setBy] = useState<By>('provider')
  const days = Array.from({ length: Number(range) }, (_, i) => dayOf(data.now, Number(range) - 1 - i))
  // The gateway counts days on its own clock, which may be ahead of UTC.
  const rows = data.days.filter((d) => d.day >= days[0])
  for (const r of rows) if (!days.includes(r.day)) days.push(r.day)
  const sum = (k: 'requests' | 'errors' | 'cost_usd' | 'tokens_in' | 'tokens_out' | 'unpriced') => rows.reduce((n, d) => n + d[k], 0)
  const priced = sum('cost_usd') > 0
  const perDay = new Map(totalsBy(rows, (r) => r.day).map((d) => [d.name, d]))
  const value = (d?: Total) => (priced ? d?.cost : d?.requests) ?? 0
  const column = priced ? t('gateway.daily') : t('gateway.dailyRequests')
  return (
    <>
      <Card title={t('gateway.traffic')} note={t('gateway.note')} actions={<Segmented label={t('gateway.range')} value={range} onChange={setRange} options={[['7', t('gateway.week')], ['30', t('gateway.month')]]} />}>
        <div className="pad">
          <Sources sources={[data.source]} now={data.now} />
          <dl className="figures">
            <div><dt className="m">{t('gateway.requests')}</dt><dd className="big num">{compact(sum('requests'))}</dd></div>
            <div><dt className="m">{t('gateway.tokens')}</dt><dd className="big num">{compact(sum('tokens_in') + sum('tokens_out'))}</dd></div>
            <div><dt className="m">{t('gateway.cost')}</dt><dd className="big num">{money(sum('cost_usd'))}</dd></div>
            <div><dt className="m">{t('gateway.errors')}</dt><dd className="big num">{compact(sum('errors'))}</dd></div>
          </dl>
          {sum('unpriced') > 0 && <p className="m">{t('gateway.unpriced', { count: sum('unpriced') })}</p>}
        </div>
        {!rows.length ? <Empty>{t('gateway.noTraffic')}</Empty> : (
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
        <Card title={t('gateway.by')} actions={<Segmented label={t('gateway.by')} value={by} onChange={setBy} options={[['provider', t('gateway.provider')], ['model', t('gateway.model')], ['agent_key', t('gateway.agentKey')]]} />}>
          <Table.Table label={t('gateway.by')}>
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

const ready = (data: Data, snapshot: GatewaySnapshot) => {
  // An old report can not say what is true now, so nothing shows as ready or healthy.
  const live = data.source.state === 'live'
  return { live, resting: live ? snapshot.cooling.filter((c) => c.until > data.now) : [] }
}

function Providers({ data, snapshot }: Props) {
  const { live, resting } = ready(data, snapshot)
  return (
    <Card title={t('gateway.providers')}>
      <ul className="list">
        {snapshot.providers.map((p) => {
          const down = resting.filter((c) => c.provider === p.name)
          return (
            <li key={p.name}>
              <div>
                <p>{p.name}</p>
                <p className="m">{t('gateway.keyCount', { count: p.keys })} · {p.formats.join(', ')}{p.may_train && ` · ${t('gateway.mayTrain')}`}</p>
                {(p.models ?? []).map((m) => <p key={m.name} className="m">{m.name}{m.price_in !== undefined && m.price_out !== undefined && ` · ${t('gateway.price', { in: usd(m.price_in), out: usd(m.price_out) })}`}</p>)}
                {live && (snapshot.balances ?? []).filter((b) => b.provider === p.name).map((b) => <p key={`${b.key}|${b.currency}`} className="m">{t('gateway.balance', { key: b.key, value: new Intl.NumberFormat(locale(), { style: 'currency', currency: b.currency }).format(b.remaining) })}</p>)}
                {down.map((c) => <p key={`${c.key}|${c.model}`} className="m">{[c.key, c.model].filter(Boolean).join(', ')}: {t(`gateway.reason.${c.reason.replaceAll(' ', '_') as 'key_rejected'}`)}, {t('gateway.until', { time: dateTime(c.until) })}</p>)}
              </div>
              <Status s={p.disabled ? 'off' : !live ? 'unknown' : down.length ? 'warn' : 'ok'} label={p.disabled ? t('gateway.off') : !live ? undefined : down.length ? t('gateway.resting') : t('gateway.ready')} />
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

function Keys({ snapshot }: Props) {
  return (
    <Card title={t('gateway.keys')} note={t('gateway.keysNote')}>
      <ul className="list">
        {snapshot.agent_keys.map((k) => {
          const over = k.daily_budget_usd > 0 && k.spent_today_usd >= k.daily_budget_usd
          return (
            <li key={k.name}>
              <div>
                <p>{k.name}</p>
                <p className="m">{k.daily_budget_usd > 0 ? t('gateway.spent', { spent: money(k.spent_today_usd), budget: money(k.daily_budget_usd) }) : t('gateway.spentFree', { spent: money(k.spent_today_usd) })}</p>
              </div>
              {(k.disabled || over) && <Status s={k.disabled ? 'off' : 'warn'} label={t(k.disabled ? 'gateway.off' : 'gateway.over')} />}
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

function Combos({ snapshot }: Props) {
  return (
    <Card title={t('gateway.combos')}>
      {!snapshot.combos.length ? <Empty>{t('gateway.noCombos')}</Empty> : (
        <ul className="list">
          {snapshot.combos.map((c) => (
            <li key={c.name}>
              <div>
                <p>{c.name}</p>
                <p className="m">{c.steps.map((s) => `${s.provider}/${s.model}`).join(', ')}</p>
              </div>
              <span className="m">{(strategies as readonly string[]).includes(c.strategy) ? t(`gateway.strategy.${c.strategy as 'fallback'}`) : c.strategy}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

/** The commands are not words, so they are the same in every language. */
const tools = {
  'Claude Code': (url: string) => `ORBIT_GATEWAY_KEY=ogw_... orbit-gateway connect claude -url ${url}`,
  Codex: (url: string) => `orbit-gateway connect codex -url ${url} -model coding`,
  OpenCode: (url: string) => `orbit-gateway connect opencode -url ${url} -model coding`,
}

function Endpoint({ data, snapshot }: Props) {
  const { live, resting } = ready(data, snapshot)
  const on = snapshot.providers.filter((p) => !p.disabled)
  const down = new Set(resting.map((c) => c.provider))
  return (
    <>
      <Card title={t('gateway.endpoint.title')} note={t('gateway.endpoint.note')}>
        <div className="pad linksetup">
          <Sources sources={[data.source]} now={data.now} />
          <Copy label={t('gateway.endpoint.url')} text={`${location.origin}/v1`} />
          {live && <p className="m">{t('gateway.endpoint.state', { ready: on.filter((p) => !down.has(p.name)).length, total: on.length })}</p>}
        </div>
      </Card>
      <Card title={t('gateway.endpoint.tools')} note={t('gateway.endpoint.toolsNote')}>
        <div className="pad linksetup">
          {Object.entries(tools).map(([name, command]) => <Copy key={name} label={name} text={command(location.origin)} />)}
        </div>
      </Card>
    </>
  )
}

function Requests({ data, snapshot }: Props) {
  const [show, setShow] = useState<'all' | 'errors'>('all')
  const rows = (snapshot.recent ?? []).filter((r) => show === 'all' || r.status >= 400)
  return (
    <Card title={t('gateway.requests')} note={t('gateway.log.note')} actions={<Segmented label={t('gateway.log.show')} value={show} onChange={setShow} options={[['all', t('gateway.log.all')], ['errors', t('gateway.errors')]]} />}>
      <div className="pad"><Sources sources={[data.source]} now={data.now} /></div>
      {!rows.length ? <Empty>{t('gateway.log.empty')}</Empty> : (
        <Table.Table label={t('gateway.requests')}>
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

type Props = { data: Data; snapshot: GatewaySnapshot }
type Sub = { label: Key; show: (p: Props) => ReactNode; part?: 'providers' | 'agents' | 'combos' }
const subs: Record<string, Sub> = {
  '': { label: 'nav.gwEndpoint', show: (p) => <Endpoint {...p} /> },
  providers: { label: 'nav.gwProviders', show: (p) => <Providers {...p} />, part: 'providers' },
  combos: { label: 'nav.gwCombos', show: (p) => <Combos {...p} />, part: 'combos' },
  keys: { label: 'nav.gwKeys', show: (p) => <Keys {...p} />, part: 'agents' },
  usage: { label: 'nav.usage', show: (p) => <Traffic data={p.data} /> },
  requests: { label: 'nav.gwRequests', show: (p) => <Requests {...p} /> },
}

export default function Gateway({ url }: PageProps) {
  const q = useLive<Data>('/api/m/gateway/list')
  const sub = subs[url.split('?')[0].split('/')[2] ?? ''] ?? subs['']
  return (
    <>
      <PageHeader title={t(sub.label)} lead={t('gateway.lead')} />
      <Load q={q}>
        {(data) => (!data.snapshot ? <Card><Empty>{t('gateway.empty')}</Empty></Card> : (
          <>
            {data.source.state !== 'live' && <p className="m">{t('gateway.stale')}</p>}
            {sub.show({ data, snapshot: data.snapshot })}
            {sub.part && data.source.state === 'live' && <GatewayControl key={sub.part} part={sub.part} snapshot={data.snapshot} control={data.control} now={data.now} />}
          </>
        ))}
      </Load>
    </>
  )
}
