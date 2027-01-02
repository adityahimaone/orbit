import { lazy, type ReactNode, Suspense } from 'react'
import type { PageProps } from '../App'
import { type Change, type GatewayDay, type GatewaySnapshot, settled } from '../gateway'
import type { SourceState } from '../format'
import { type Key, t } from '../i18n'
import { useLive } from '../live'
import type { Asked } from '../gateway-requests'
import { GatewayRequests } from '../parts/GatewayRequests'
import { type Gateway as State, LastChange, Setup } from '../parts/gateway/change'
import { Combos } from '../parts/gateway/Combos'
import { Endpoint } from '../parts/gateway/Endpoint'
import { Keys } from '../parts/gateway/Keys'
import { Provider } from '../parts/gateway/Provider'
import { Providers } from '../parts/gateway/Providers'
import { Quota } from '../parts/gateway/Quota'
import { Saver } from '../parts/gateway/Saver'
import { Card, Empty, Load, PageHeader, Skeleton } from '../ui/kit'

// Charts and the logos of the tools are only loaded where they are shown.
const Usage = lazy(() => import('../parts/gateway/Usage'))
const Tools = lazy(() => import('../parts/gateway/Tools'))

type Data = { now: number; source: SourceState; snapshot: GatewaySnapshot | null; days: GatewayDay[]; control: { keys: string[]; last: Change | null; requests?: Asked[] } }
type Shown = { data: Data; gateway: State; go: (to: string) => void; id: string }
/** `edits`: settings can be changed there, so it says how to allow that. */
type Sub = { label: Key; lead: Key; edits?: boolean; show: (p: Shown) => ReactNode }

/** In the order of the menu of 9Router. */
const subs: Record<string, Sub> = {
  '': { label: 'nav.gwEndpoint', lead: 'gateway.lead.endpoint', edits: true, show: ({ data, gateway }) => <><Endpoint {...gateway} source={data.source} days={data.days} /><Keys {...gateway} days={data.days} /></> },
  providers: { label: 'nav.gwProviders', lead: 'gateway.lead.providers', edits: true, show: ({ gateway, go, id }) => (id ? <Provider key={id} {...gateway} name={id} go={go} /> : <Providers {...gateway} go={go} />) },
  combos: { label: 'nav.gwCombos', lead: 'gateway.lead.combos', edits: true, show: ({ gateway }) => <Combos {...gateway} /> },
  usage: { label: 'nav.gwUsage', lead: 'gateway.lead.usage', show: ({ data, gateway }) => <Suspense fallback={<Skeleton rows={6} />}><Usage data={data} snapshot={gateway.reported} /></Suspense> },
  quota: { label: 'nav.gwQuota', lead: 'gateway.lead.quota', show: ({ data, gateway, go }) => <Quota {...gateway} source={data.source} go={go} /> },
  'token-saver': { label: 'nav.gwSaver', lead: 'gateway.lead.saver', edits: true, show: ({ gateway }) => <Saver {...gateway} /> },
  'cli-tools': { label: 'nav.gwTools', lead: 'gateway.lead.tools', show: ({ gateway }) => <Suspense fallback={<Skeleton rows={4} />}><Tools snapshot={gateway.snapshot} /></Suspense> },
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
          const gateway = { snapshot: settled(data.snapshot, data.control.last), reported: data.snapshot, control: data.control, now: data.now, live: data.source.state === 'live' }
          return (
            <>
              {!gateway.live && <p className="m">{t('gateway.stale')}</p>}
              {sub.edits && <LastChange {...gateway} />}
              <GatewayRequests asked={data.control.requests ?? []} {...gateway} />
              {sub.show({ data, go, id: decoded(id), gateway })}
              {sub.edits && <Setup snapshot={gateway.snapshot} />}
            </>
          )
        }}
      </Load>
    </>
  )
}
