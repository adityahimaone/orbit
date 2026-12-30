import { Switch, SwitchThumb } from '@ui-sdk/react/switch'
import { send } from '../actions'
import { dateTime, moduleName } from '../format'
import { t, tx } from '../i18n'
import { useLive } from '../live'
import { asks, type Locks as State } from '../locks'
import { Button } from '../ui/button'
import { Card, Load, Status } from '../ui/kit'

/** The part before the dot. Computers and the account are not modules, so they have names of their own. */
const feature = (id: string) => id.split('.')[0]
const featureName = (id: string) => tx(`settings.locks.features.${id}`, moduleName(id))
const actionName = (id: string) => tx(`settings.locks.actions.${id}.label`, id)

const flip = (ids: string[], on: boolean) => { void send('/api/locks', 'PUT', { ids, on }, t('settings.locks.saved')) }

function Toggle({ name, checked, disabled, onChange }: { name: string; checked: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  return <Switch className="toggle" aria-label={t('settings.locks.ask', { name })} checked={checked} disabled={disabled} onCheckedChange={onChange}><SwitchThumb /></Switch>
}

export function Locks() {
  const q = useLive<State>('/api/locks')
  const lockdown = (on: boolean) => { void send('/api/lockdown', 'PUT', { on }, t(on ? 'settings.locks.lockedDown' : 'settings.locks.lifted')) }
  return (
    <Load q={q}>
      {(d) => {
        const down = !!d.lockdown_at
        const features = [...new Set(d.locks.map(feature))]
        return (
          <>
            <Card title={t('settings.locks.lockdown')} note={t('settings.locks.lockdownNote')}
              actions={down
                ? <Button type="button" className="btn" onClick={() => lockdown(false)}>{t('settings.locks.lift')}</Button>
                : <Button type="button" className="danger" onClick={() => lockdown(true)}>{t('settings.locks.start')}</Button>}>
              <div className="pad">
                <Status s={down ? 'warn' : d.off.length ? 'unknown' : 'ok'} label={down ? t('settings.locks.since', { date: dateTime(d.lockdown_at) }) : d.off.length ? t('settings.locks.someOff', { count: d.off.length }) : t('settings.locks.allOn')} />
              </div>
            </Card>
            {features.map((f) => {
              const ids = d.locks.filter((id) => feature(id) === f)
              return (
                <Card key={f} title={featureName(f)} note={!down && ids.some((id) => !asks(d, id)) ? t('settings.locks.someOff', { count: ids.filter((id) => !asks(d, id)).length }) : undefined} actions={ids.length > 1 && <Toggle name={featureName(f)} checked={ids.every((id) => asks(d, id))} disabled={down} onChange={(on) => flip(ids, on)} />}>
                  <ul className="list">
                    {ids.map((id) => (
                      <li key={id}>
                        <div>
                          <strong>{actionName(id)}</strong>
                          <p className="m">{tx(`settings.locks.actions.${id}.note`, '')}</p>
                          {down && d.off.includes(id) && <p className="m">{t('settings.locks.offAfter')}</p>}
                        </div>
                        <Toggle name={actionName(id)} checked={asks(d, id)} disabled={down} onChange={(on) => flip([id], on)} />
                      </li>
                    ))}
                  </ul>
                </Card>
              )
            })}
            <Card title={t('settings.locks.fixed')} note={t('settings.locks.fixedNote')}>
              <ul className="list">
                {d.fixed.map((id) => <li key={id}><div><strong>{actionName(id)}</strong><p className="m">{tx(`settings.locks.actions.${id}.note`, '')}</p></div><Status s="ok" label={t('settings.locks.always')} /></li>)}
              </ul>
            </Card>
          </>
        )
      }}
    </Load>
  )
}
