import type { PageProps } from '../App'
import { date, number, sourceError } from '../format'
import { locale, t } from '../i18n'
import { useLive } from '../live'
import type { Costs as Data, Totals } from '../types'
import { Brand } from '../ui/brand'
import { Button } from '../ui/button'
import { Card, Empty, Load, PageHeader, Sources } from '../ui/kit'
import { Columns } from '../ui/plot'
import * as Table from '../ui/table'
import { Assistants } from './Assistants'

const compact = (v: number) => new Intl.NumberFormat(locale(), { notation: v >= 10_000 ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(v)
const money = (currency: string, v: number) => new Intl.NumberFormat(locale(), { style: 'currency', currency, maximumFractionDigits: currency === 'IDR' || currency === 'JPY' ? 0 : 2 }).format(v)

function Amounts({ label, note, totals }: { label: string; note?: string; totals: Totals }) {
  const list = Object.entries(totals)
  return (
    <Card title={label} note={note}>
      <div className="pad">
        {list.length ? list.map(([currency, v]) => <p key={currency} className="big">{money(currency, v)}</p>) : <p className="m">{t('costs.none')}</p>}
      </div>
    </Card>
  )
}

function Subscriptions({ data, go }: { data: Data; go: PageProps['go'] }) {
  // The most expensive per month first; one-off and unreadable ones last.
  const items = [...data.items].sort((a, b) => (b.monthly ?? -1) - (a.monthly ?? -1))
  return (
    <Card title={t('costs.subscriptions')} note={t('costs.subscriptionsNote')} actions={<Button type="button" className="btn small" onClick={() => go('/renewal')}>{t('costs.open')}</Button>}>
      {!items.length && <Empty>{t('costs.empty')}</Empty>}
      <ul className="list">
        {items.map((i) => (
          <li key={i.id}>
            <div>
              <p><Brand name={i.name} mark />{i.name}</p>
              <p className="m">{date(i.due)} · {t(`renewal.${i.cycle}`)}{i.amount && ` · ${i.amount}`}</p>
            </div>
            <span className="num">{!i.currency ? <span className="m">{t('costs.noAmount')}</span> : i.monthly === null ? <span className="m">{t('costs.once')}</span> : t('costs.perMonth', { value: money(i.currency, i.monthly) })}</span>
          </li>
        ))}
      </ul>
      {data.unread > 0 && <p className="m pad">{t('costs.unread', { count: data.unread })}</p>}
    </Card>
  )
}

function Usage({ data }: { data: Data }) {
  const { usage, ai, now } = data
  const failed = ai.error ? sourceError(ai.error) : ''
  if (!usage) return <Card title={t('costs.ai')}><Empty>{failed || t('costs.aiEmpty')}</Empty></Card>
  const sum = (k: 'tokens' | 'requests' | 'cost') => usage.days.reduce((n, d) => n + d[k], 0)
  return (
    <>
      <Card title={t('costs.ai')} note={t('costs.aiNote')}>
        <div className="pad">
          <Sources sources={[ai]} now={now} />
          <dl className="figures">
            <div><dt className="m">{t('costs.tokens')}</dt><dd className="big num">{compact(sum('tokens'))}</dd></div>
            <div><dt className="m">{t('costs.requests')}</dt><dd className="big num">{compact(sum('requests'))}</dd></div>
            <div><dt className="m">{t('costs.estimate')}</dt><dd className="big num">{money('USD', sum('cost'))}</dd></div>
          </dl>
          <p className="m">{t('costs.estimateNote')}</p>
        </div>
        <div className="pageviz">
          <Columns label={t('costs.daily')} height={220} columns={usage.days.map((d) => ({
            id: d.day, label: new Date(`${d.day}T00:00:00Z`).toLocaleDateString(locale(), { day: 'numeric', month: 'short', timeZone: 'UTC' }),
            title: `${date(d.day)}: ${number(d.tokens)}`, parts: [{ id: 'tokens', name: t('costs.tokens'), value: d.tokens, color: 'var(--g1)' }],
          }))} />
        </div>
      </Card>
      <Card title={t('costs.models')}>
        {!usage.models.length ? <Empty>{t('costs.noTraffic')}</Empty> : (
          <Table.Table label={t('costs.models')}>
            <Table.Head columns={[t('costs.model'), t('costs.provider'), { text: t('costs.requests'), num: true }, { text: t('costs.input'), num: true }, { text: t('costs.output'), num: true }, { text: t('costs.estimate'), num: true }]} />
            <Table.Body>
              {usage.models.map((m) => (
                <Table.Row key={`${m.model}|${m.provider}`}>
                  <Table.RowHead>{m.model}</Table.RowHead>
                  <Table.Cell>{m.provider}</Table.Cell>
                  <Table.Cell className="num">{compact(m.requests)}</Table.Cell>
                  <Table.Cell className="num">{compact(m.input)}</Table.Cell>
                  <Table.Cell className="num">{compact(m.output)}</Table.Cell>
                  <Table.Cell className="num">{money('USD', m.cost)}</Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Table>
        )}
      </Card>
    </>
  )
}

export default function Costs({ go }: PageProps) {
  const q = useLive<Data>('/api/m/costs/list')
  return (
    <>
      <PageHeader title={t('nav.costs')} lead={t('costs.lead')} />
      <Load q={q}>
        {(data) => (
          <>
            <div className="cols">
              <Amounts label={t('costs.next', { month: new Date(`${data.month}-01T00:00:00Z`).toLocaleDateString(locale(), { month: 'long', year: 'numeric', timeZone: 'UTC' }) })} totals={data.next} />
              <Amounts label={t('costs.average')} note={t('costs.averageNote')} totals={data.average} />
            </div>
            <Assistants computers={data.computers} now={data.now} />
            <Usage data={data} />
            <Subscriptions data={data} go={go} />
          </>
        )}
      </Load>
    </>
  )
}
