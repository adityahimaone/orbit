import { Switch, SwitchThumb } from '@ui-sdk/react/switch'
import { send } from '../actions'
import { age } from '../format'
import { t } from '../i18n'
import { useLive } from '../live'
import type { AlertConfig } from '../types'
import { Button } from '../ui/button'
import { Card, Load, Status } from '../ui/kit'

export function Telegram() {
  const q = useLive<AlertConfig>('/api/alerts')
  return (
    <Card quiet title={t('settings.telegram')}>
      <Load q={q}>
        {(c) => (
          <ul className="list">
            <li>
              <div>
                <Status s={!c.configured ? 'off' : c.error ? 'danger' : 'ok'} label={t(c.configured ? 'settings.configured' : 'settings.notConfigured', { name: 'Telegram' })} />
                <p className="m">{!c.configured ? t('settings.telegramSetup') : c.sent_at ? t('settings.lastAlert', { age: age(c.sent_at, Date.now()) }) : t('settings.noAlertYet')}</p>
                {c.error && <p className="err">{t('settings.alertError', { error: c.error })}</p>}
              </div>
              <Button type="button" className="btn small" disabled={!c.configured} onClick={() => send('/api/alerts/test', 'POST', undefined, t('settings.testSent'))}>{t('settings.sendTest')}</Button>
            </li>
            <li>
              <div><strong>{t('settings.alertsOn')}</strong><p className="m">{t('settings.alertsOnNote')}</p></div>
              <Switch className="toggle" aria-label={t('settings.alertsOn')} checked={c.enabled} onCheckedChange={(on) => { void send('/api/alerts', 'PUT', { enabled: on }) }}><SwitchThumb /></Switch>
            </li>
          </ul>
        )}
      </Load>
    </Card>
  )
}
