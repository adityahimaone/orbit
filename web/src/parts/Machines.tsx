import { lazy, Suspense, useState } from 'react'
import { send } from '../actions'
import { age, type Mark } from '../format'
import { t } from '../i18n'
import type { Machine, Tools } from '../types'
import { Button } from '../ui/button'
import { Icon } from '../ui/icons'
import { Card, Confirm, Empty, Segmented, Status } from '../ui/kit'

const MachineForm = lazy(() => import('./MachineForm'))

function machineStatus(m: Machine): { s: Mark; label: string } {
  if (!m.enabled) return { s: 'off', label: t('tools.off') }
  if (m.online) return { s: 'ok', label: t('machines.online') }
  return m.seen_at ? { s: 'danger', label: t('machines.offline') } : { s: 'unknown', label: t('machines.waiting') }
}

/** Computers that share MCP servers over Orbit Link, and which of those servers are in use. */
export default function Machines({ data }: { data: Tools }) {
  const [adding, setAdding] = useState(false)
  const [removing, setRemoving] = useState<Machine | null>(null)
  const now = Date.now()
  const base = '/api/m/tools/machines'
  return (
    <Card quiet title={t('machines.title')} note={t('machines.note')} actions={<Button type="button" className="btn small" onClick={() => setAdding(true)}><Icon name="plus" size={15} />{t('machines.add')}</Button>}>
      {!data.machines.length ? <Empty>{t('machines.empty')}</Empty> : (
        <ul className="list">
          {data.machines.map((m) => {
            const status = machineStatus(m)
            return (
              <li key={m.id} className="machine">
                <div className="machinehead">
                  <div>
                    <strong className="status">{m.name}<span className="m"><Status s={status.s} label={status.label} /></span></strong>
                    <p className="m">{t('machines.shares', { count: m.servers.length })}{m.seen_at && !m.online ? ` · ${t('agents.used', { age: age(m.seen_at, now) })}` : ''}</p>
                  </div>
                  <div className="row">
                    <Button type="button" className="btn small" onClick={() => send(`${base}/${m.id}/${m.enabled ? 'off' : 'on'}`, 'POST')}>{m.enabled ? t('machines.switchOff') : t('machines.switchOn')}</Button>
                    <Button type="button" className="btn small danger" onClick={() => setRemoving(m)}>{t('common.delete')}</Button>
                  </div>
                </div>
                <div className="machinehead">
                  <div><strong>{t('machines.desk')}</strong><p className="m">{t(`machines.deskNotes.${m.desk || 'off'}`)}</p></div>
                  <Segmented label={`${t('machines.desk')}: ${m.name}`} value={m.desk || 'off'} options={[['off', t('tools.off')], ['read', t('machines.deskRead')], ['write', t('machines.deskWrite')], ['words', t('machines.deskWords')]] as const}
                    onChange={(v) => v !== (m.desk || 'off') && send(`${base}/${m.id}/desk`, v === 'off' ? 'DELETE' : 'PUT', v === 'off' ? undefined : { access: v })} />
                </div>
                {m.servers.length > 0 && (
                  <ul className="offers" aria-label={t('machines.shares', { count: m.servers.length })}>
                    {m.servers.map((o) => (
                      <li key={o.name}>
                        <div><strong>{o.name}</strong> <span className="chip">{t(`machines.kinds.${o.kind}`)}</span>{o.changed && <p className="m">{t('machines.changedNote')}</p>}</div>
                        {o.connection && !o.changed ? <span className="m">{t('machines.inUse')}</span> : (
                          <Button type="button" className="btn small" aria-label={`${o.changed ? t('machines.accept') : t('machines.use')}: ${o.name}`} disabled={!m.enabled} onClick={() => send(`${base}/${m.id}/servers/${o.name}`, 'POST', { hash: o.hash }, t('machines.used', { name: o.name }))}>{o.changed ? t('machines.accept') : t('machines.use')}</Button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {adding && <Suspense fallback={null}><MachineForm onClose={() => setAdding(false)} /></Suspense>}
      {removing && <Confirm title={t('machines.removeTitle', { name: removing.name })} text={t('machines.removeText')} action={t('common.delete')} onClose={() => setRemoving(null)} onYes={async () => { await send(`${base}/${removing.id}`, 'DELETE', undefined, t('machines.removed')); setRemoving(null) }} />}
    </Card>
  )
}
