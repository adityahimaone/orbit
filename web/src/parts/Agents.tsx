import { lazy, Suspense, useState } from 'react'
import { age, dateTime, type Mark } from '../format'
import { t } from '../i18n'
import type { HubAgent, Tools } from '../types'
import { Button } from '../ui/button'
import { Icon } from '../ui/icons'
import { Card, Empty, Status } from '../ui/kit'

const AgentForm = lazy(() => import('./AgentForm'))

function agentStatus(a: HubAgent, ready: boolean): { s: Mark; label: string } {
  if (!a.enabled) return { s: 'off', label: t('tools.off') }
  if (a.expired) return { s: 'danger', label: t('agents.expired') }
  if (!ready) return { s: 'warn', label: t('agents.notReady') }
  return a.used_at ? { s: 'ok', label: t('agents.allowed') } : { s: 'unknown', label: t('agents.neverUsed') }
}

/** Who may use the tools. Each agent has its own address and token. */
export default function Agents({ data }: { data: Tools }) {
  const [form, setForm] = useState<HubAgent | 'new' | null>(null)
  const now = Date.now()
  return (
    <>
      <Card quiet title={t('agents.title')} note={t('agents.note')} actions={<Button type="button" className="btn small" onClick={() => setForm('new')}><Icon name="plus" size={15} />{t('agents.add')}</Button>}>
        {!data.agents_ready && <p className="note">{t('agents.setup')}</p>}
        {!data.agents.length ? <Empty>{t('agents.empty')}</Empty> : (
          <ul className="list">
            {data.agents.map((a) => {
              const status = agentStatus(a, data.agents_ready)
              return (
                <li key={a.id}>
                  <div>
                    <strong className="status">{a.name}<span className="m"><Status s={status.s} label={status.label} /></span></strong>
                    <p className="m">{a.connections.map((id) => data.connections.find((c) => c.id === id)?.name ?? id).join(', ') || t('agents.noServers')}{a.only_tools.length ? ` · ${t('agents.limited', { list: a.only_tools.join(', ') })}` : ''}{a.browser ? ` · ${t('agents.browser')}` : ''}{a.direct ? ` · ${t('agents.shapes.direct')}` : ''}</p>
                    <p className="m">{t('agents.calls', { count: a.calls })}{a.used_at ? ` · ${t('agents.used', { age: age(a.used_at, now) })}` : ''}{a.expires_at ? ` · ${t('tools.expiresOn', { date: dateTime(a.expires_at) })}` : ''}</p>
                  </div>
                  <Button type="button" className="btn small" onClick={() => setForm(a)}>{t('common.edit')}</Button>
                </li>
              )
            })}
          </ul>
        )}
      </Card>
      {form && <Suspense fallback={null}><AgentForm agent={form === 'new' ? null : form} data={data} onClose={() => setForm(null)} /></Suspense>}
    </>
  )
}
