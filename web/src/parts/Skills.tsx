import { lazy, Suspense, useState } from 'react'
import { send } from '../actions'
import { age, visible } from '../format'
import { t } from '../i18n'
import { useLive } from '../live'
import type { SkillImport, SkillInfo, Tools } from '../types'
import { Button } from '../ui/button'
import { Icon } from '../ui/icons'
import { Card, Empty, ErrorState, Load, Status } from '../ui/kit'
import { Copy } from './Copy'

const SkillForm = lazy(() => import('./SkillForm'))
const SkillReview = lazy(() => import('./SkillReview'))

/** Instructions that every agent can read through Orbit. */
export default function Skills({ data }: { data: Tools }) {
  const q = useLive<{ skills: SkillInfo[]; max: number }>('/api/m/tools/skills')
  const sent = useLive<{ imports: SkillImport[] }>('/api/m/tools/skill-imports')
  const [open, setOpen] = useState<string | null>(null)
  const [reading, setReading] = useState<string | null>(null)
  const now = Date.now()
  const own = data.connections.find((c) => c.app === 'orbit')
  const input = { name: 'Orbit', url: 'orbit://self', auth: 'none', token: '', expires_at: null, enabled: true }
  const waiting = sent.data?.imports ?? []
  const next = () => setReading(waiting[waiting.findIndex((s) => s.name === reading) + 1]?.name ?? null)
  return (
    <>
      {sent.error && <ErrorState message={sent.error} stale={!!sent.data} />}
      {waiting.length > 0 && (
        <Card title={t('skills.waiting', { count: waiting.length })} note={t('skills.waitingNote')} actions={<Button type="button" className="primary small" onClick={() => setReading(waiting[0].name)}>{t('skills.start')}</Button>}>
          <ul className="list">
            {waiting.map((s) => (
              <li key={s.name}>
                <div>
                  <strong className="status">{s.name}{s.known && <span className="chip">{t('skills.replaces')}</span>}</strong>
                  <p className="m">{visible(s.description)}</p>
                  <p className="m">{t('skills.sent', { name: s.sender, age: age(s.at, now) })}{s.source && ` · ${s.source.replace('https://github.com/', '')}`}{s.files > 0 && ` · ${t('skills.files', { count: s.files })}`}</p>
                </div>
                <Button type="button" className="btn small" aria-label={`${t('skills.read')}: ${s.name}`} onClick={() => setReading(s.name)}>{t('skills.read')}</Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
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
                    <p className="m">{t('skills.changed', { age: age(s.updated_at, now) })}{s.source ? ` · ${s.source.replace(/^https:\/\/(raw\.githubusercontent|github)\.com\//, '')}` : ''}{s.files > 0 && ` · ${t('skills.files', { count: s.files })}`}</p>
                  </div>
                  <Button type="button" className="btn small" aria-label={`${t('common.edit')}: ${s.name}`} onClick={() => setOpen(s.name)}>{t('common.edit')}</Button>
                </li>
              ))}
            </ul>
          ))}
        </Load>
        {!!q.data?.skills.length && <div className="pad"><p className="m">{t('skills.computer')}</p><Copy text={t('skills.command')} label={t('vault.terminal')} /></div>}
        <div className="pad"><p className="m">{t('skills.sendNote')}</p><Copy text={t('skills.sendCommand')} label={t('vault.terminal')} /></div>
      </Card>
      {open !== null && <Suspense fallback={null}><SkillForm name={open} onClose={() => setOpen(null)} /></Suspense>}
      {reading !== null && <Suspense fallback={null}><SkillReview key={reading} name={reading} left={waiting.length} onNext={next} onClose={() => setReading(null)} /></Suspense>}
    </>
  )
}
