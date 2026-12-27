import { send } from '../../actions'
import { LIVING_BRAIN } from '../../context'
import { age } from '../../format'
import { t } from '../../i18n'
import { useLive } from '../../live'
import type { VaultView } from '../../types'
import { Button } from '../../ui/button'
import { Card, Empty, Load, Sources, Status } from '../../ui/kit'
import { ExtLink } from '../../ui/link'
import type { VaultDevice } from '../../vaultMap'

export const syncMark = { synced: 'ok', syncing: 'ok', behind: 'warn', conflict: 'warn', offline: 'off', idle: 'off', never: 'unknown' } as const
const PLATFORM: Record<string, string> = { macos: 'macOS', windows: 'Windows', android: 'Android', ios: 'iOS', linux: 'Linux' }
const ask = (device?: string) => send('/api/m/context/sync', 'POST', device ? { device } : {}, t('context.syncAsked'))

function Row({ d, can }: { d: VaultDevice; can: boolean }) {
  const hub = d.role === 'hub'
  return (
    <li>
      <div>
        <p><strong>{d.name}</strong></p>
        <p className="m">{hub ? t('context.hubRole') : PLATFORM[d.platform] ?? d.platform}{d.state !== 'never' && ` · ${t('context.progress', { pct: Math.round(d.progress_pct) })}`}{!!Date.parse(d.last_seen_at) && ` · ${t('context.seen', { age: age(Date.parse(d.last_seen_at) / 1000, Date.now()) })}`}</p>
      </div>
      <div className="row">
        <Status s={syncMark[d.state] ?? 'unknown'} label={t(`context.state.${d.state}`)} />
        {can && !hub && <Button type="button" className="btn small" aria-label={`${t('context.syncNow')}: ${d.name}`} onClick={() => ask(d.id)}>{t('context.syncNow')}</Button>}
      </div>
    </li>
  )
}

export default function Sync() {
  const q = useLive<VaultView>('/api/m/context/vault')
  return (
    <Load q={q}>
      {({ available, status, sources, can_sync }) => {
        if (!available) return <Card title={t('nav.ctxSync')} quiet><Empty>{t('context.vaultOff')}</Empty></Card>
        const stale = sources[0]?.state === 'stale'
        return (
          <>
            <Sources sources={sources} now={Date.now()} />
            {stale && <p className="banner">{t('context.vaultStale')}</p>}
            <Card title={t('context.devices')} note={status ? t('context.head', { count: status.total_notes }) : undefined} actions={can_sync ? <Button type="button" className="primary" onClick={() => ask()}>{t('context.syncAll')}</Button> : undefined}>
              {!status?.devices.length ? <Empty>{t(status ? 'context.noDevices' : 'context.vaultNever')}</Empty> : <ul className="list">{status.devices.map((d) => <Row key={d.id} d={d} can={can_sync} />)}</ul>}
              {!can_sync && <p className="pad m">{t('context.syncOff')}</p>}
            </Card>
            {status && (
              <Card title={t('context.waitingThere')} actions={<ExtLink className="aslink btn" href={LIVING_BRAIN}>{t('context.openLiving')}</ExtLink>}>
                <ul className="list">
                  {(['conflicts', 'proposals', 'triage', 'inbox'] as const).map((k) => (
                    <li key={k}><div><p>{t(`context.count.${k}`)}</p></div><Status s={status[k] && k !== 'inbox' ? 'warn' : 'ok'} label={String(status[k])} /></li>
                  ))}
                </ul>
              </Card>
            )}
          </>
        )
      }}
    </Load>
  )
}
