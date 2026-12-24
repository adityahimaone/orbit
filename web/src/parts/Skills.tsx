import { lazy, Suspense, useState } from 'react'
import { send } from '../actions'
import { age } from '../format'
import { t } from '../i18n'
import { useLive } from '../live'
import type { SkillInfo, Tools } from '../types'
import { Button } from '../ui/button'
import { Icon } from '../ui/icons'
import { Card, Empty, Load, Status } from '../ui/kit'
import { Copy } from './Copy'

const SkillForm = lazy(() => import('./SkillForm'))

/** Instructions that every agent can read through Orbit. */
export default function Skills({ data }: { data: Tools }) {
  const q = useLive<{ skills: SkillInfo[]; max: number }>('/api/m/tools/skills')
  const [open, setOpen] = useState<string | null>(null)
  const now = Date.now()
  const own = data.connections.find((c) => c.app === 'orbit')
  const input = { name: 'Orbit', url: 'orbit://self', auth: 'none', token: '', expires_at: null, enabled: true }
  return (
    <>
      <Card quiet title={t('skills.title')} note={t('skills.note')} actions={<Button type="button" className="btn small" onClick={() => setOpen('')}><Icon name="plus" size={15} />{t('skills.add')}</Button>}>
        {!own && (
          <div className="toolbar">
            <span className="m">{t('skills.needsOrbit')}</span>
            <Button type="button" className="primary small" onClick={() => send('/api/m/tools/connections', 'POST', input, t('mcp.added', { name: 'Orbit' }))}>{t('skills.addOrbit')}</Button>
          </div>
        )}
        <Load q={q} rows={3}>
          {(d) => (!d.skills.length ? <Empty>{t('skills.empty')}</Empty> : (
            <ul className="list">
              {d.skills.map((s) => (
                <li key={s.name}>
                  <div>
                    <strong className="status">{s.name}{!s.enabled && <span className="m"><Status s="off" label={t('tools.off')} /></span>}</strong>
                    <p className="m">{s.description}</p>
                    <p className="m">{t('skills.changed', { age: age(s.updated_at, now) })}{s.source ? ` · ${s.source.replace('https://raw.githubusercontent.com/', '')}` : ''}</p>
                  </div>
                  <Button type="button" className="btn small" aria-label={`${t('common.edit')}: ${s.name}`} onClick={() => setOpen(s.name)}>{t('common.edit')}</Button>
                </li>
              ))}
            </ul>
          ))}
        </Load>
        {!!q.data?.skills.length && <div className="pad"><p className="m">{t('skills.computer')}</p><Copy text={t('skills.command')} label={t('vault.terminal')} /></div>}
      </Card>
      {open !== null && <Suspense fallback={null}><SkillForm name={open} onClose={() => setOpen(null)} /></Suspense>}
    </>
  )
}
