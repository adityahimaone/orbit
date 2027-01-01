import { useState } from 'react'
import { send } from '../../actions'
import { LIVING_BRAIN } from '../../context'
import { age } from '../../format'
import { t } from '../../i18n'
import { useLive } from '../../live'
import type { VaultView } from '../../types'
import { Button } from '../../ui/button'
import { Card, Empty, Load, Sources, Status } from '../../ui/kit'
import { ExtLink } from '../../ui/link'
import { isStale, vaultCheck, type VaultDevice, type VaultMap, type VaultStatus } from '../../vaultMap'

export const syncMark = { synced: 'ok', syncing: 'ok', behind: 'warn', conflict: 'warn', offline: 'off', idle: 'off', never: 'unknown' } as const
const PLATFORM: Record<string, string> = { macos: 'macOS', windows: 'Windows', android: 'Android', ios: 'iOS', linux: 'Linux' }
const ask = (device?: string) => send('/api/m/context/sync', 'POST', device ? { device } : {}, t('context.syncAsked'))

function Row({ d, can }: { d: VaultDevice; can: boolean }) {
  const hub = d.role === 'hub', stale = isStale(d, Date.now())
  return (
    <li>
      <div>
        <p><strong>{d.name}</strong></p>
        <p className="m">{hub ? t('context.hubRole') : PLATFORM[d.platform] ?? d.platform}{d.state !== 'never' && ` · ${t('context.progress', { pct: Math.round(d.progress_pct) })}`}{!!Date.parse(d.last_seen_at) && ` · ${t('context.seen', { age: age(Date.parse(d.last_seen_at) / 1000, Date.now()) })}`}</p>
        {!hub && d.state !== 'never' && d.last_synced_at !== undefined && (
          <p className="m">{Date.parse(d.last_synced_at ?? '') ? t('context.synced_at', { age: age(Date.parse(d.last_synced_at!) / 1000, Date.now()) }) : t('context.neverSynced')}{!!d.pending_ops && ` · ${t('context.pending', { count: d.pending_ops })}`}{d.app_version && ` · ${t('context.plugin', { version: d.app_version })}`}</p>
        )}
        {d.last_error && <p className="m">{d.last_error === 'hidden' ? t('context.hiddenError') : t('context.deviceError', { error: d.last_error })}</p>}
      </div>
      <div className="row">
        <Status s={stale ? 'warn' : syncMark[d.state] ?? 'unknown'} label={stale ? t('context.staleDevice') : t(`context.state.${d.state}`)} />
        {can && !hub && <Button type="button" className="btn small" aria-label={`${t('context.syncNow')}: ${d.name}`} onClick={() => ask(d.id)}>{t('context.syncNow')}</Button>}
      </div>
    </li>
  )
}

function Check({ status, map }: { status: VaultStatus; map: VaultMap }) {
  if (!status.folders) return <Card title={t('context.check')} quiet><Empty>{t('context.checkOld')}</Empty></Card>
  const rows = vaultCheck(status, map)
  const held = status.held_back ?? 0
  const shown = map.notes.length
  return (
    <Card title={t('context.check')} note={t('context.shownOf', { shown, total: status.total_notes })}>
      <p className="pad m">{t('context.checkLead')}</p>
      <ul className="list">
        {rows.map((f) => {
          const why = [f.total > f.visible && t('context.notAllowed', { count: f.total - f.visible }), f.visible > f.shown && t('context.keptOut', { count: f.visible - f.shown })].filter(Boolean)
          return (
            <li key={f.folder}>
              <div><p><code>{f.folder || t('context.rootFolder')}</code></p><p className="m">{why.join(' · ') || t('context.allShown')}</p></div>
              <Status s={why.length ? 'warn' : 'ok'} label={t('context.counts', { shown: f.shown, total: f.total })} />
            </li>
          )
        })}
        {!!held && <li><div><p>{t('context.heldBack')}</p></div><Status s="off" label={t('context.counts', { shown: 0, total: held })} /></li>}
      </ul>
    </Card>
  )
}

export default function Sync() {
  const q = useLive<VaultView>('/api/m/context/vault')
  const [more, setMore] = useState(false)
  return (
    <Load q={q}>
      {({ available, status, map, sources, can_sync }) => {
        if (!available) return <Card title={t('nav.ctxSync')} quiet><Empty>{t('context.vaultOff')}</Empty></Card>
        const stale = sources[0]?.state === 'stale'
        // Every Tailscale computer is listed by the hub. Those that never ran the plugin fold away.
        const used = status?.devices.filter((d) => d.state !== 'never') ?? []
        const unused = status?.devices.filter((d) => d.state === 'never') ?? []
        const rows = (list: VaultDevice[]) => <ul className="list">{list.map((d) => <Row key={d.id} d={d} can={can_sync} />)}</ul>
        return (
          <>
            <Sources sources={sources} now={Date.now()} />
            {stale && <p className="banner">{t('context.vaultStale')}</p>}
            <Card title={t('context.devices')} note={status ? t('context.head', { count: status.total_notes }) : undefined} actions={can_sync ? <Button type="button" className="primary" onClick={() => ask()}>{t('context.syncAll')}</Button> : undefined}>
              {!status?.devices.length ? <Empty>{t(status ? 'context.noDevices' : 'context.vaultNever')}</Empty> : rows(used)}
              {!!unused.length && (
                <>
                  <Button type="button" className="treerow" aria-expanded={more} onClick={() => setMore(!more)}><span aria-hidden="true">{more ? '▾' : '▸'}</span><span>{t('context.unused', { count: unused.length })}</span></Button>
                  {more && rows(unused)}
                </>
              )}
              {!can_sync && <p className="pad m">{t('context.syncOff')}</p>}
            </Card>
            {status && map && <Check status={status} map={map} />}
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
