import { useState } from 'react'
import { type Change, type GatewayDay, type GatewaySnapshot, strategies, type Total, totalsBy } from '../gateway'
import { date, dateTime, number } from '../format'
import { locale, t } from '../i18n'
import { useLive } from '../live'
import { GatewayControl } from '../parts/GatewayControl'
import type { SourceState } from '../format'
import { Card, Empty, Load, PageHeader, Segmented, Sources, Status } from '../ui/kit'
import { Columns } from '../ui/plot'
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

function Setup({ data, snapshot }: { data: Data; snapshot: GatewaySnapshot }) {
  // An old report can not say what is true now, so nothing shows as ready or healthy.
  const live = data.source.state === 'live'
  const resting = live ? snapshot.cooling.filter((c) => c.until > data.now) : []
  return (
    <>
      {!live && <p className="m">{t('gateway.stale')}</p>}
      <div className="cols">
        <Card title={t('gateway.providers')}>
          <ul className="list">
            {snapshot.providers.map((p) => {
              const down = resting.filter((c) => c.provider === p.name)
              return (
                <li key={p.name}>
                  <div>
                    <p>{p.name}</p>
                    <p className="m">{t('gateway.keyCount', { count: p.keys })} · {p.formats.join(', ')}{p.may_train && ` · ${t('gateway.mayTrain')}`}</p>
                    {live && (snapshot.balances ?? []).filter((b) => b.provider === p.name).map((b) => <p key={`${b.key}|${b.currency}`} className="m">{t('gateway.balance', { key: b.key, value: new Intl.NumberFormat(locale(), { style: 'currency', currency: b.currency }).format(b.remaining) })}</p>)}
                    {down.map((c) => <p key={`${c.key}|${c.model}`} className="m">{[c.key, c.model].filter(Boolean).join(', ')}: {t(`gateway.reason.${c.reason.replaceAll(' ', '_') as 'key_rejected'}`)}, {t('gateway.until', { time: dateTime(c.until) })}</p>)}
                  </div>
                  <Status s={p.disabled ? 'off' : !live ? 'unknown' : down.length ? 'warn' : 'ok'} label={p.disabled ? t('gateway.off') : !live ? undefined : down.length ? t('gateway.resting') : t('gateway.ready')} />
                </li>
              )
            })}
          </ul>
        </Card>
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
      </div>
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
    </>
  )
}

export default function Gateway() {
  const q = useLive<Data>('/api/m/gateway/list')
  return (
    <>
      <PageHeader title={t('nav.gateway')} lead={t('gateway.lead')} />
      <Load q={q}>
        {(data) => (!data.snapshot ? <Card><Empty>{t('gateway.empty')}</Empty></Card> : (
          <>
            <Traffic data={data} />
            <Setup data={data} snapshot={data.snapshot} />
            {data.source.state === 'live' && <GatewayControl snapshot={data.snapshot} control={data.control} now={data.now} />}
          </>
        ))}
      </Load>
    </>
  )
}
