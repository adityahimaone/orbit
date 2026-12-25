import { useState } from 'react'
import type { PageProps } from '../App'
import { act, send } from '../actions'
import { api } from '../api'
import { dateTime } from '../format'
import { t } from '../i18n'
import { useLive } from '../live'
import { Button } from '../ui/button'
import { Card, Confirm, Load, Status } from '../ui/kit'

export function Emergency({ reloadAuth }: PageProps) {
  const q = useLive<{ paused_at: number }>('/api/emergency')
  const [ask, setAsk] = useState(false)
  const lock = async () => { if (await act(() => api('/api/emergency', 'POST'), t('settings.emergency.done'))) reloadAuth() }
  return (
    <>
      <Card quiet title={t('settings.emergency.agents')}>
        <Load q={q}>
          {({ paused_at }) => (
            <ul className="list">
              <li>
                <div>
                  <Status s={paused_at ? 'warn' : 'ok'} label={t(paused_at ? 'settings.emergency.paused' : 'settings.emergency.running')} />
                  <p className="m">{paused_at ? t('settings.emergency.since', { date: dateTime(paused_at) }) : t('settings.emergency.runningNote')}</p>
                </div>
                {!!paused_at && <Button type="button" className="btn small" onClick={() => { void send('/api/emergency', 'DELETE', undefined, t('settings.emergency.resumed')) }}>{t('settings.emergency.resume')}</Button>}
              </li>
            </ul>
          )}
        </Load>
      </Card>
      <Card title={t('settings.emergency.lock')} note={t('settings.emergency.lockNote')}
        actions={<Button type="button" className="danger" onClick={() => setAsk(true)}>{t('settings.emergency.lock')}</Button>}>
        <ul className="list">
          {(['sessions', 'agents', 'runs', 'not'] as const).map((k) => <li key={k}><div><strong>{t(`settings.emergency.does.${k}.label`)}</strong><p className="m">{t(`settings.emergency.does.${k}.note`)}</p></div></li>)}
        </ul>
      </Card>
      {ask && <Confirm title={t('settings.emergency.title')} text={t('settings.emergency.text')} action={t('settings.emergency.lock')} onClose={() => setAsk(false)} onYes={() => { void lock() }} />}
    </>
  )
}
