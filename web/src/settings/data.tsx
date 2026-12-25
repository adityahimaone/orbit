import { send } from '../actions'
import { age, sourceError } from '../format'
import { locale, t, tx } from '../i18n'
import { useLive } from '../live'
import type { Integration, Source, Upstream, Version } from '../types'
import { Button } from '../ui/button'
import { Icon } from '../ui/icons'
import { Card, Load, Status } from '../ui/kit'

const NAMES: Record<string, string> = { 'cf-api': 'Cloudflare API', 'cf-graphql': 'Cloudflare analytics', github: 'GitHub', typesafe: 'TypeSafe (Jev)', turso: 'Turso' }
export const upstreamName = (id: string) => NAMES[id] ?? id.replace(/^gmail:/, 'Gmail ')

function Upstreams() {
  const list = useLive<Upstream[]>('/api/upstreams')
  const clock = (at: number) => new Intl.DateTimeFormat(locale(), { hour: '2-digit', minute: '2-digit' }).format(at * 1000)
  return (
    <Card title={t('settings.upstream.title')} note={t('settings.upstream.note')}>
      <Load q={list}>
        {(all) => (
          <ul className="list">
            {all.map((u) => {
              const name = upstreamName(u.id)
              return (
                <li key={u.id}>
                  <div>
                    <Status s={u.cut ? 'danger' : u.failures ? 'warn' : 'ok'} label={t(u.cut ? 'settings.upstream.cut' : u.failures ? 'settings.upstream.failing' : 'settings.upstream.ok', { name, count: u.failures })} />
                    {u.cut && u.reason && <p className="m">{t(`settings.upstream.reason.${u.reason}`)}{u.retry_at ? ` ${t('settings.upstream.retry', { time: clock(u.retry_at) })}` : ''}</p>}
                  </div>
                  {u.cut
                    ? <Button type="button" className="btn small" onClick={() => send(`/api/upstreams/${u.id}/try`, 'POST', undefined, t('settings.upstream.tried', { name }))}><Icon name="sync" size={15} />{t('settings.upstream.try')}</Button>
                    : <Button type="button" className="btn small" onClick={() => send(`/api/upstreams/${u.id}/cut`, 'POST', undefined, t('settings.upstream.stopped', { name }))}>{t('settings.upstream.stop')}</Button>}
                </li>
              )
            })}
          </ul>
        )}
      </Load>
    </Card>
  )
}

export function Sources() {
  const sources = useLive<Source[]>('/api/sources')
  const version = useLive<Version>('/api/version').data
  const now = Date.now()
  return (
    <>
    <Card quiet title={t('settings.dataSources')}>
      {version?.commit && <p className="m pad">{t('settings.version', { commit: version.commit })}</p>}
      <Load q={sources}>
        {(list) => (
          <ul className="list">
            {list.map((s) => (
              <li key={s.source}>
                <div>
                  <Status s={!s.enabled ? 'off' : s.state === 'live' ? (s.error ? 'warn' : 'ok') : 'unknown'} label={s.source} />
                  {s.delayed && <span className="chip">{t('settings.delayed')}</span>}
                  <p className="m">{!s.enabled ? t('settings.moduleOff') : `${age(s.ok_at, now)}${s.state === 'stale' ? ` (${t('source.stale')})` : ''} · ${t('settings.every', { count: Math.round(s.interval_seconds / 60) })}`}</p>
                  {s.error && <p className="err">{t('source.failed', { age: age(s.tried_at, Date.now()), error: sourceError(s.error) })}</p>}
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
    <Upstreams />
    </>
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
