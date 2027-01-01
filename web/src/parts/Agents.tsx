import { lazy, Suspense, useState } from 'react'
import { act } from '../actions'
import { clientOf } from '../agentClients'
import { api } from '../api'
import { age, dateTime, type Mark } from '../format'
import { t, tx } from '../i18n'
import type { HubAgent, Tools } from '../types'
import { Brand } from '../ui/brand'
import { Button } from '../ui/button'
import { Icon } from '../ui/icons'
import { Card, Empty, Skeleton, Status } from '../ui/kit'
import ConnectApp, { ProofLine, type Proof } from './ConnectApp'

const AgentForm = lazy(() => import('./AgentForm'))
const Connect = lazy(() => import('./Connect'))
const NewConnection = lazy(() => import('./NewConnection'))

const SHOWN = 4

function agentStatus(a: HubAgent, ready: boolean): { s: Mark; label: string } {
  if (!a.enabled) return { s: 'off', label: t('tools.off') }
  if (a.expired) return { s: 'danger', label: t('agents.expired') }
  // An app of a computer does not use /mcp, so only its own last call counts.
  if (a.link) return a.link.error ? { s: 'danger', label: tx(`pair.failed.${a.link.error}`, t('pair.failed.failed')) } : a.link.ok_at ? { s: 'ok', label: t('pair.proven') } : { s: 'unknown', label: t('pair.waiting') }
  if (!ready) return { s: 'warn', label: t('agents.notReady') }
  return a.used_at ? { s: 'ok', label: t('agents.allowed') } : { s: 'unknown', label: t('agents.neverUsed') }
}

/** Who may use the tools. Each connection has its own address, token and apps. */
export default function Agents({ data, adding, pairing, go }: { data: Tools; adding: boolean; pairing: boolean; go: (to: string) => void }) {
  const [editing, setEditing] = useState<HubAgent | null>(null)
  const [connecting, setConnecting] = useState<{ agent: HubAgent; token?: string } | null>(null)
  const [tested, setTested] = useState<Record<string, Proof>>({})
  const test = (id: string) => act(async () => { const { probe } = await api<{ probe: Proof }>(`/api/m/tools/apps/${id}/test`, 'POST'); setTested((all) => ({ ...all, [id]: probe })) }, () => t('pair.tested'))
  const now = Date.now()
  return (
    <>
      {!data.agents_ready && data.agents.some((a) => !a.link) && <p className="note">{t('agents.setup')}</p>}
      <Suspense fallback={<Skeleton rows={4} />}>
        {adding ? <NewConnection data={data} onCancel={() => go('/tools/agents')} onMade={(agent, token) => { go('/tools/agents'); setConnecting({ agent, token }) }} />
          : !data.agents.length ? <Card><Empty>{t('agents.empty')}</Empty></Card>
          : (
            <ul className="shelf connections">
              {data.agents.map((a) => {
                const status = agentStatus(a, data.agents_ready)
                const apps = a.connections.map((id) => data.connections.find((c) => c.id === id)).filter((c) => !!c)
                const client = clientOf(a.client)
                return (
                  <li key={a.id} className="appcard">
                    <div className="appline"><Brand app={a.client} name={a.name} /><div><h2>{a.name}</h2><Status s={status.s} label={status.label} /></div></div>
                    {apps.length ? (
                      <ul>
                        {apps.slice(0, SHOWN).map((c) => <li key={c.id} className="appline"><Brand app={c.app} name={c.name} /><span>{c.name}</span></li>)}
                        {apps.length > SHOWN && <li className="m">{t('connect.moreApps', { count: apps.length - SHOWN })}</li>}
                      </ul>
                    ) : <p className="m">{t('agents.noServers')}</p>}
                    <p className="m">{[a.trusted ? t('agents.trust') : '', a.client && client.id !== 'other' && client.name !== a.name ? client.name : '', a.browser ? t('agents.browser') : '', a.direct ? t('agents.shapes.direct') : '', a.only_tools.length ? t('agents.limited', { list: a.only_tools.join(', ') }) : ''].filter(Boolean).join(' · ')}</p>
                    <p className="m">{t('agents.calls', { count: a.calls })}{a.used_at ? ` · ${t('agents.used', { age: age(a.used_at, now) })}` : ''}{a.expires_at ? ` · ${t('tools.expiresOn', { date: dateTime(a.expires_at) })}` : ''}</p>
                    {a.link && tested[a.id] && <ProofLine proof={tested[a.id]} app={a.link.app} />}
                    <div className="row">
                      {a.link ? <Button type="button" className="btn small" aria-label={t('pair.testTitle', { name: a.name })} onClick={() => test(a.id)}><Icon name="check" size={15} />{t('pair.test')}</Button>
                        : <Button type="button" className="btn small" aria-label={t('connect.title', { name: a.name })} onClick={() => setConnecting({ agent: a })}><Icon name="plug" size={15} />{t('connect.connect')}</Button>}
                      <Button type="button" className="btn small" aria-label={t('tools.editTitle', { name: a.name })} onClick={() => setEditing(a)}>{t('common.edit')}</Button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        {pairing && <ConnectApp data={data} go={go} onClose={() => go('/tools/agents')} />}
        {editing && <AgentForm agent={editing} data={data} onClose={() => setEditing(null)} />}
        {connecting && <Connect agent={connecting.agent} token={connecting.token} onClose={() => setConnecting(null)} />}
      </Suspense>
    </>
  )
}
