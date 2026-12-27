import { Command as CommandMenu, CommandEmpty, CommandInput, CommandItem, CommandList } from '@ui-sdk/react/command'
import { act, send, theme } from '../actions'
import { api } from '../api'
import { moduleName } from '../format'
import { t } from '../i18n'
import { useEffect, useState } from 'react'
import { useLive } from '../live'
import { lock } from '../lock'
import { pages } from '../nav'
import { pages as settingsPages, place } from '../settings/menu'
import { label } from '../settings/words'
import type { Apps, DbView, Devices, KanbanFound, MailView, Renewals, Setting, Source, VaultView } from '../types'
import { Icon, type IconName } from '../ui/icons'
import { Modal } from '../ui/kit'

type Command = { id: string; name: string; group: string; icon: IconName; run: () => void }

export default function Palette({ go, close, hasPin, reloadAuth }: { go: (to: string) => void; close: () => void; hasPin: boolean; reloadAuth: () => void }) {
  const devices = useLive<Devices>('/api/m/devices/list')
  const apps = useLive<Apps>('/api/m/apps/list')
  const renewals = useLive<Renewals>('/api/m/renewal/list')

  const cards = useLive<KanbanFound>('/api/m/kanban/find')
  const settings = useLive<Setting[]>('/api/settings')
  // A module that is off answers 403, so its commands are simply not there.
  const mail = useLive<MailView>('/api/m/mail/list').data
  const databases = useLive<DbView>('/api/m/databases/list').data
  const jev = useLive<{ configured: boolean }>('/api/m/jev/list').data

  // Notes of the vault are searched on the computer that holds them, a moment after typing stops.
  const [typed, setTyped] = useState('')
  const [notes, setNotes] = useState<{ q: string; hits: { slug: string; title: string }[] }>({ q: '', hits: [] })
  const hasVault = useLive<VaultView>('/api/m/context/vault').data?.available
  useEffect(() => {
    const q = typed.trim()
    if (!hasVault || q.length < 3) { setNotes({ q: '', hits: [] }); return }
    let dropped = false
    const wait = setTimeout(() => api<{ hits: { slug: string; title: string }[] }>(`/api/m/context/search?q=${encodeURIComponent(q)}`).then((r) => { if (!dropped) setNotes({ q, hits: r.hits }) }, () => {}), 350)
    return () => { dropped = true; clearTimeout(wait) }
  }, [typed, hasVault])

  const all: Command[] = [
    ...pages.map((n) => ({ id: n.to, name: t('palette.open', { page: t(n.label) }), group: n.section ? t(n.section) : t('palette.pages'), icon: n.icon, run: () => go(n.to) })),
    ...settingsPages.map((p) => ({ id: p.to, name: t('palette.open', { page: t(p.label) }), group: `${t('nav.settings')}, ${t(`nav.set.${p.group}`)}`, icon: 'set' as const, run: () => go(p.to) })),
    ...(settings.data ?? []).map((s) => ({ id: s.key, name: label(s.key), group: t('nav.settings'), icon: 'set' as const, run: () => go(place(s.key)) })),
    ...(apps.data?.monitors ?? []).map((m) => ({ id: `app:${m.id}`, name: m.name, group: moduleName('apps'), icon: 'pulse' as const, run: () => go(`/apps?a=${m.id}`) })),
    ...(devices.data?.nodes ?? []).map((n) => ({ id: `node:${n.name}`, name: n.name, group: t('palette.devices'), icon: 'dev' as const, run: () => go(`/devices?n=${encodeURIComponent(n.name)}`) })),
    ...(renewals.data?.items ?? []).map((i) => ({ id: `renewal:${i.id}`, name: i.name, group: moduleName('renewal'), icon: 'ren' as const, run: () => go('/renewal') })),
    ...(cards.data?.cards ?? []).map((c) => ({ id: `card:${c.id}`, name: c.title, group: c.board, icon: 'board' as const, run: () => go(`/kanban?b=${c.board_id}&c=${c.id}`) })),
    ...(databases?.databases ?? []).map((d) => ({ id: `db:${d.id}`, name: d.name, group: moduleName('databases'), icon: 'db' as const, run: () => go(`/databases/${encodeURIComponent(d.id)}`) })),
    ...(mail?.accounts ?? []).map((a) => ({ id: `mail:${a.id}`, name: a.kind === 'work' ? `${a.name} (${t('palette.work')})` : a.name, group: moduleName('mail'), icon: 'mail' as const, run: () => go('/mail') })),
    ...(mail?.accounts.length ? [
      { id: 'mail-digest', name: t('palette.digest'), group: t('palette.actions'), icon: 'mail' as const, run: () => go('/mail/digest') },
      { id: 'mail-sync', name: t('palette.syncMail'), group: t('palette.actions'), icon: 'sync' as const, run: () => act(async () => { for (const a of mail.accounts) await api(`/api/m/mail/accounts/${a.id}/sync`, 'POST') }, t('palette.mailSynced')) },
    ] : []),
    ...(jev?.configured ? [{ id: 'cut-jev', name: t('palette.cutJev'), group: t('palette.actions'), icon: 'jev' as const, run: () => send('/api/upstreams/typesafe/cut', 'POST', undefined, t('palette.jevCut')) }] : []),
    { id: 'theme', name: t('palette.theme'), group: t('palette.appearance'), icon: 'sun', run: () => theme() },
    { id: 'widgets', name: t('palette.widgets'), group: t('palette.appearance'), icon: 'edit', run: () => go('/?edit=1') },
    {
      id: 'refetch', name: t('palette.refetch'), group: t('palette.actions'), icon: 'sync', run: () => act(async () => {
        // Pushed sources come from the VPS agent and cannot be fetched from here.
        for (const s of await api<Source[]>('/api/sources')) if (s.enabled && !s.push) await api(`/api/sources/${s.source}/refresh`, 'POST')
      }, t('palette.refetched')),
    },
    { id: 'lock', name: hasPin ? t('nav.lockNow') : t('nav.signOut'), group: t('palette.actions'), icon: 'lock', run: () => lock(hasPin, reloadAuth) },
  ]
  // Found by their text, so the words typed take part in matching too.
  all.push(...notes.hits.map((n) => ({ id: `note:${n.slug} ${notes.q}`, name: n.title, group: t('palette.notes'), icon: 'brain' as const, run: () => go(`/context/vault?n=${encodeURIComponent(n.slug)}`) })))
  // The visible words take part in matching, so typing in either language of the UI works.
  const value = (c: Command) => `${c.group}: ${c.name} (${c.id})`

  return (
    <Modal title={t('palette.title')} className="palette" hideTitle onClose={close}>
      <CommandMenu loop onAction={(v) => { const c = all.find((x) => value(x) === v); if (c) { close(); c.run() } }}>
        <div className="paletteinput">
          <Icon name="search" />
          <CommandInput autoFocus onInput={(e) => setTyped(e.currentTarget.value)} aria-label={t('palette.label')} placeholder={t('palette.placeholder')} />
        </div>
        <CommandEmpty className="empty m">{t('palette.empty')}</CommandEmpty>
        <CommandList>
          {all.map((c) => (
            <CommandItem key={c.id} value={value(c)}>
              <Icon name={c.icon} size={16} /><span>{c.name}</span><span className="m">{c.group}</span>
            </CommandItem>
          ))}
        </CommandList>
      </CommandMenu>
    </Modal>
  )
}
