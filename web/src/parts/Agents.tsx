import { lazy, Suspense, useState } from 'react'
import { age, dateTime, type Mark, ms } from '../format'
import { t, tx } from '../i18n'
import { useLive } from '../live'
import type { HubAgent, ToolCall, Tools } from '../types'
import { Button } from '../ui/button'
import { Icon } from '../ui/icons'
import { Card, Empty, Load, Status } from '../ui/kit'
import * as Table from '../ui/table'

const AgentForm = lazy(() => import('./AgentForm'))

const callMark = (outcome: string): Mark => (outcome === 'ok' ? 'ok' : outcome === 'refused' || outcome === 'needs_approval' ? 'off' : 'danger')

function agentStatus(a: HubAgent, ready: boolean): { s: Mark; label: string } {
  if (!a.enabled) return { s: 'off', label: t('tools.off') }
  if (a.expired) return { s: 'danger', label: t('agents.expired') }
  if (!ready) return { s: 'warn', label: t('agents.notReady') }
  return a.used_at ? { s: 'ok', label: t('agents.allowed') } : { s: 'unknown', label: t('agents.neverUsed') }
}

/** Who may use the tools, and what they ran lately. */
export default function Agents({ data }: { data: Tools }) {
  const [form, setForm] = useState<HubAgent | 'new' | null>(null)
  const calls = useLive<{ calls: ToolCall[] }>('/api/m/tools/calls')
  const now = Date.now()
  const names = new Map(data.agents.map((a) => [a.id, a.name]))
  return (
    <>
      <Card title={t('agents.title')} note={t('agents.note')} actions={<Button type="button" className="btn small" onClick={() => setForm('new')}><Icon name="plus" size={15} />{t('agents.add')}</Button>}>
        {!data.agents_ready && <p className="note">{t('agents.setup')}</p>}
        {!data.agents.length ? <Empty>{t('agents.empty')}</Empty> : (
          <ul className="list">
            {data.agents.map((a) => {
              const status = agentStatus(a, data.agents_ready)
              return (
                <li key={a.id}>
                  <div>
                    <strong className="status">{a.name}<span className="m"><Status s={status.s} label={status.label} /></span></strong>
                    <p className="m">{a.connections.map((id) => data.connections.find((c) => c.id === id)?.name ?? id).join(', ') || t('agents.noServers')}</p>
                    <p className="m">{t('agents.calls', { count: a.calls })}{a.used_at ? ` · ${t('agents.used', { age: age(a.used_at, now) })}` : ''}{a.expires_at ? ` · ${t('tools.expiresOn', { date: dateTime(a.expires_at) })}` : ''}</p>
                  </div>
                  <Button type="button" className="btn small" onClick={() => setForm(a)}>{t('common.edit')}</Button>
                </li>
              )
            })}
          </ul>
        )}
      </Card>
      {data.agents.length > 0 && (
        <Card title={t('agents.history')} note={t('agents.historyNote')}>
          <Load q={calls} rows={3}>
            {(d) => (!d.calls.length ? <Empty>{t('agents.noCalls')}</Empty> : (
              <Table.Table label={t('agents.history')}>
                <Table.Head columns={[t('agents.tool'), t('agents.outcome'), t('agents.agent'), t('agents.when'), t('agents.took')]} />
                <Table.Body>
                  {d.calls.slice(0, 20).map((c) => (
                    <Table.Row key={c.id}>
                      <Table.RowHead>{c.tool || '—'}{c.connection && <span className="m"> {c.connection}</span>}</Table.RowHead>
                      <Table.Cell><Status s={callMark(c.outcome)} label={tx(`agents.outcomes.${c.outcome}`, tx(`tools.error.${c.outcome}`, c.outcome))} /></Table.Cell>
                      <Table.Cell className="m">{names.get(c.agent) ?? c.agent}</Table.Cell>
                      <Table.Cell className="m">{age(c.at, now)}</Table.Cell>
                      <Table.Cell className="m">{ms(c.ms)}</Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table.Table>
            ))}
          </Load>
        </Card>
      )}
      {form && <Suspense fallback={null}><AgentForm agent={form === 'new' ? null : form} connections={data.connections} onClose={() => setForm(null)} /></Suspense>}
    </>
  )
}
