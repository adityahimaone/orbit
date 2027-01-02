// The address, and in one line whether anything behind it works.
import { type SourceState } from '../../format'
import type { GatewayDay } from '../../gateway'
import { gatewayBase } from '../../gatewayBase'
import { t } from '../../i18n'
import { Card, Sources } from '../../ui/kit'
import { Copy } from '../Copy'
import type { Gateway } from './change'
import { money } from './money'

export function Endpoint({ snapshot, now, live, source, days }: Gateway & { source: SourceState; days: GatewayDay[] }) {
  const down = new Set(snapshot.cooling.filter((c) => c.until > now).map((c) => c.provider))
  const on = snapshot.providers.filter((p) => !p.disabled)
  const today = days.filter((d) => d.day === new Date(now * 1000).toISOString().slice(0, 10))
  const sum = (k: 'requests' | 'cost_usd') => today.reduce((n, d) => n + d[k], 0)
  const facts: [string, string][] = [
    [t('gateway.providers'), live ? t('gateway.endpoint.ready', { ready: on.filter((p) => !down.has(p.name)).length, total: on.length }) : '—'],
    [t('gateway.endpoint.activeKeys'), String(snapshot.agent_keys.filter((a) => !a.disabled).length)],
    [t('gateway.endpoint.requestsToday'), String(sum('requests'))],
    [t('gateway.endpoint.costToday'), money(sum('cost_usd'))],
  ]
  return (
    <Card title={t('gateway.endpoint.title')} note={t('gateway.endpoint.note')}>
      <div className="pad linksetup">
        <Copy label={t('gateway.endpoint.url')} text={`${gatewayBase()}/v1`} />
        <dl className="gwfacts">{facts.map(([label, text]) => <div key={label}><dt className="m">{label}</dt><dd className="num">{text}</dd></div>)}</dl>
        <Sources sources={[source]} now={now} />
      </div>
    </Card>
  )
}
