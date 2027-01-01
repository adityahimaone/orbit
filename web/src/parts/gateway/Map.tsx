// The providers around the gateway, as 9Router draws them. A lit line had requests in the range.
import { presetOf } from '../../gateway-catalog'
import type { GatewaySnapshot } from '../../gateway'
import { number } from '../../format'
import { t } from '../../i18n'
import { ProviderMark } from './mark'

export function ProviderMap({ snapshot, requests }: { snapshot: GatewaySnapshot; requests: Map<string, number> }) {
  // Those with traffic first, so that they keep their place when there are many.
  const all = [...snapshot.providers].sort((a, b) => (requests.get(b.name) ?? 0) - (requests.get(a.name) ?? 0) || a.name.localeCompare(b.name))
  const shown = all.slice(0, 16)
  const at = (i: number) => {
    const angle = (i / shown.length) * 2 * Math.PI - Math.PI / 2
    return { x: 50 + 38 * Math.cos(angle), y: 50 + 42 * Math.sin(angle) }
  }
  return (
    <div className="gwmap">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {shown.map((p, i) => <line key={p.name} x1="50" y1="50" x2={at(i).x} y2={at(i).y} className={requests.get(p.name) ? 'lit' : undefined} vectorEffect="non-scaling-stroke" />)}
      </svg>
      <span className="gwnode hub">{t('nav.gateway')}</span>
      <ul>
        {shown.map((p, i) => (
          <li key={p.name} className={requests.get(p.name) ? 'gwnode lit' : 'gwnode'} style={{ left: `${at(i).x}%`, top: `${at(i).y}%` }}>
            <ProviderMark preset={presetOf(p)?.id} name={p.name} size={14} />
            <span>{p.name}</span>
            <span className="sr">{t('gateway.cards.mapRequests', { count: requests.get(p.name) ?? 0, n: number(requests.get(p.name) ?? 0) })}</span>
          </li>
        ))}
      </ul>
      {all.length > shown.length && <p className="m">{t('gateway.combo.more', { count: all.length - shown.length })}</p>}
    </div>
  )
}
