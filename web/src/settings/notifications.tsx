import { Switch, SwitchThumb } from '@ui-sdk/react/switch'
import { send } from '../actions'
import { age } from '../format'
import { t } from '../i18n'
import { useLive } from '../live'
import type { AlertConfig } from '../types'
import { Button } from '../ui/button'
import { Card, Load, Status } from '../ui/kit'
import { Picker } from '../ui/picker'

const HOURS = Array.from({ length: 24 }, (_, h) => [String(h), `${String(h).padStart(2, '0')}:00`] as const)

const save = (c: AlertConfig, change: Partial<AlertConfig>) => {
  const { enabled, quiet, quiet_from, quiet_to } = { ...c, ...change }
  void send('/api/alerts', 'PUT', { enabled, quiet, quiet_from, quiet_to })
}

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
              <Switch className="toggle" aria-label={t('settings.alertsOn')} checked={c.enabled} onCheckedChange={(on) => save(c, { enabled: on })}><SwitchThumb /></Switch>
            </li>
          </ul>
        )}
      </Load>
    </Card>
  )
}

export function Quiet() {
  const q = useLive<AlertConfig>('/api/alerts')
  return (
    <Card quiet title={t('settings.quiet')}>
      <Load q={q}>
        {(c) => {
          // The same hour twice would mean no quiet hours at all; the switch does that.
          const hours = (other: number) => HOURS.filter(([h]) => Number(h) !== other)
          return (
            <ul className="list">
              <li>
                <div><strong>{t('settings.quiet')}</strong>{!c.enabled && <p className="m">{t('settings.quietNeeds')}</p>}</div>
                <Switch className="toggle" aria-label={t('settings.quiet')} checked={c.quiet} disabled={!c.enabled} onCheckedChange={(on) => save(c, { quiet: on })}><SwitchThumb /></Switch>
              </li>
              {c.enabled && c.quiet && (
                <li>
                  <div className="formgrid">
                    <Picker label={t('settings.quietFrom')} value={String(c.quiet_from)} options={hours(c.quiet_to)} onChange={(v) => save(c, { quiet_from: Number(v) })} />
                    <Picker label={t('settings.quietTo')} value={String(c.quiet_to)} options={hours(c.quiet_from)} onChange={(v) => save(c, { quiet_to: Number(v) })} />
                  </div>
                </li>
              )}
            </ul>
          )
        }}
      </Load>
    </Card>
  )
}
