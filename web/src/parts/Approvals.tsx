import { send } from '../actions'
import { age, dateTime, visible } from '../format'
import { t } from '../i18n'
import { useLive } from '../live'
import type { Approval, Tools } from '../types'
import { Button } from '../ui/button'
import { Card, ErrorState } from '../ui/kit'

/** Calls that wait for the owner. Hidden while there are none. */
export default function Approvals({ data, wanted }: { data: Tools; wanted?: string | null }) {
  const q = useLive<{ approvals: Approval[] }>('/api/m/tools/approvals')
  const now = Date.now()
  const open = q.data?.approvals.filter((a) => a.expires_at * 1000 > now) ?? []
  if (q.error) return <ErrorState message={q.error} stale={!!q.data} />
  // The one from the link comes first.
  open.sort((a, b) => Number(b.id === wanted) - Number(a.id === wanted))
  const gone = !!wanted && !!q.data && !open.some((a) => a.id === wanted)
  if (!open.length) return gone ? <Card title={t('approvals.title')} note={t('approvals.gone')}>{null}</Card> : null
  const answer = (a: Approval, what: 'approve' | 'deny') => send(`/api/m/tools/approvals/${a.id}/${what}`, 'POST', undefined, t(what === 'approve' ? 'approvals.approved' : 'approvals.denied'))
  return (
    <Card title={t('approvals.title')} note={t(gone ? 'approvals.gone' : 'approvals.note')}>
      <ul className="list">
        {open.map((a) => (
          <li key={a.id} className="approval">
            <div>
              <strong>{t('approvals.wants', { agent: data.agents.find((x) => x.id === a.agent)?.name ?? a.agent, tool: a.tool })}</strong>
              <p className="m">{t('approvals.on', { server: data.connections.find((c) => c.id === a.connection)?.name ?? a.connection, age: age(a.created_at, now), time: dateTime(a.expires_at) })}</p>
            </div>
            {a.dangerous && <p className="note">{t('approvals.dangerous')}</p>}
            {a.caution && <p className="m">{t('approvals.caution')}</p>}
            {a.changed && <p className="note">{t('approvals.changed')}</p>}
            {/* Never cut short: the buttons come after everything that will be sent. */}
            {a.args === null ? <p className="note">{t('approvals.unreadable')}</p>
              : !Object.keys(a.args).length ? <p className="m">{t('approvals.noInput')}</p>
                : <pre className="definition" aria-label={t('approvals.input')}>{visible(JSON.stringify(a.args, null, 2))}</pre>}
            <div className="row">
              <Button type="button" className="primary" disabled={a.changed || a.args === null} onClick={() => answer(a, 'approve')}>{t('approvals.approve')}</Button>
              <Button type="button" className="btn" onClick={() => answer(a, 'deny')}>{t('approvals.deny')}</Button>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  )
}
