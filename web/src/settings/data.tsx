import { send } from '../actions'
import { age } from '../format'
import { t, tx } from '../i18n'
import { useLive } from '../live'
import type { Integration, Source, Version } from '../types'
import { Button } from '../ui/button'
import { Icon } from '../ui/icons'
import { Card, Load, Status } from '../ui/kit'

export function Sources() {
  const sources = useLive<Source[]>('/api/sources')
  const version = useLive<Version>('/api/version').data
  const now = Date.now()
  return (
    <Card quiet title={t('settings.dataSources')}>
      {version?.commit && <p className="m pad">{t('settings.version', { commit: version.commit })}</p>}
      <Load q={sources}>
        {(list) => (
          <ul className="list">
            {list.map((s) => (
              <li key={s.source}>
                <div>
                  <Status s={!s.enabled ? 'off' : s.state === 'live' ? (s.error ? 'warn' : 'ok') : 'unknown'} label={s.source} />
                  <p className="m">{!s.enabled ? t('settings.moduleOff') : `${age(s.ok_at, now)}${s.state === 'stale' ? ` (${t('source.stale')})` : ''} · ${t('settings.every', { count: Math.round(s.interval_seconds / 60) })}`}</p>
                  {s.error && <p className="err">{s.error}</p>}
                </div>
                {s.push
                  ? <span className="chip">{t('settings.pushed')}</span>
                  : <Button type="button" className="btn small" disabled={!s.enabled} onClick={() => send(`/api/sources/${s.source}/refresh`, 'POST', undefined, t('settings.refetched', { source: s.source }))}><Icon name="sync" size={15} />{t('settings.refetch')}</Button>}
              </li>
            ))}
          </ul>
        )}
      </Load>
    </Card>
  )
}

export function Integrations() {
  const setup = useLive<Integration[]>('/api/integrations')
  return (
    <Card quiet title={t('settings.integrations')}>
      <Load q={setup}>
        {(list) => (
          <ul className="list">
            {list.map((i) => (
              <li key={i.id}>
                <div>
                  <Status s={i.configured ? 'ok' : 'off'} label={t(i.configured ? 'settings.configured' : 'settings.notConfigured', { name: tx(`settings.integration.${i.id}.name`, i.name) })} />
                  <p className="m"><code>{tx(`settings.integration.${i.id}.env`, i.env)}</code></p>
                  <p className="m">{t('settings.permission', { scope: tx(`settings.integration.${i.id}.scope`, i.scope) })}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Load>
    </Card>
  )
}
