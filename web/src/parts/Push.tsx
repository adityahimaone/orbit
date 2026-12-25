import { age } from '../format'
import { t } from '../i18n'
import { useLive } from '../live'
import { sniff } from '../browser'
import { send } from '../actions'
import { type Push, usePush } from '../push'
import { Button } from '../ui/button'
import { Card, Load, Status } from '../ui/kit'
import { NavLink } from '../ui/link'

const nameOf = (ua: string) => {
  const { app, os } = sniff(ua)
  return os ? t('push.named', { app: app || t('push.other'), os }) : app || t('push.other')
}

/** Settings: this browser, and every other one that gets notifications. */
export function Devices() {
  const q = useLive<Push>('/api/push')
  const { here, mine, on, off } = usePush(q.data)
  return (
    <Card quiet title={t('push.title')} actions={q.data?.devices.length ? <Button type="button" className="btn small" onClick={() => send('/api/push/test', 'POST', undefined, t('push.tested'))}>{t('push.test')}</Button> : undefined}>
      <Load q={q}>
        {(p) => (
          <ul className="list">
            {here !== 'on' && here !== 'checking' && (
              <li>
                <div><strong>{t('push.this')}</strong><p className="m">{p.ready ? t(`push.here.${here}`) : t('errors.vault_not_configured')}</p></div>
                {here === 'off' && <Button type="button" className="primary" disabled={!p.ready} onClick={on}>{t('push.enable')}</Button>}
              </li>
            )}
            {p.devices.map((d) => (
              <li key={d.id}>
                <div>
                  <strong>{nameOf(d.agent)}{d.id === mine && <span className="chip">{t('push.this')}</span>}</strong>
                  <Status s={d.error ? 'danger' : 'ok'} label={d.error ? t('push.failed', { error: d.error }) : d.sent_at ? t('push.last', { age: age(d.sent_at, Date.now()) }) : t('push.never')} />
                </div>
                <Button type="button" className="btn small danger" aria-label={`${t('push.disable')}: ${nameOf(d.agent)}`} onClick={() => off(d.id)}>{t('push.disable')}</Button>
              </li>
            ))}
          </ul>
        )}
      </Load>
    </Card>
  )
}

/** One line on the Today page while this browser has no notifications. */
export function Invite({ go }: { go: (to: string) => void }) {
  const q = useLive<Push>('/api/push')
  const { here, on } = usePush(q.data)
  if (!q.data?.ready || (here !== 'off' && here !== 'install')) return null
  return (
    <div className="pad calsetup">
      <div className="row">
        <p className="m grow">{t(here === 'off' ? 'push.invite' : 'push.here.install')}</p>
        {here === 'off' && <Button type="button" className="btn small" onClick={on}>{t('push.enable')}</Button>}
        <NavLink className="btn small" to="/settings/notifications/push" go={go}>{t('push.settings')}</NavLink>
      </div>
    </div>
  )
}
