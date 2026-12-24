import { Switch, SwitchThumb } from '@ui-sdk/react/switch'
import { send } from '../actions'
import { moduleName } from '../format'
import { t, tx } from '../i18n'
import { useLive } from '../live'
import type { Module } from '../types'
import { Card, Load } from '../ui/kit'

export function Switches() {
  const q = useLive<Module[]>('/api/modules')
  return (
    <Card quiet title={t('settings.pages.switches.label')}>
      <Load q={q}>
        {(mods) => (
          <ul className="list">
            {mods.map((m) => (
              <li key={m.id}>
                <div><strong>{moduleName(m.id)}</strong><p className="m">{tx(`settings.about.${m.id}`, '')}</p></div>
                <Switch className="toggle" aria-label={t('settings.moduleSwitch', { name: moduleName(m.id) })} checked={m.enabled} onCheckedChange={(on) => { send(`/api/modules/${m.id}`, 'PUT', { enabled: on }, t('settings.moduleSaved')) }}><SwitchThumb /></Switch>
              </li>
            ))}
          </ul>
        )}
      </Load>
    </Card>
  )
}
