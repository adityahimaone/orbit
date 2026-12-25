import { Command as CommandMenu, CommandEmpty, CommandInput, CommandItem, CommandList } from '@ui-sdk/react/command'
import { act, theme } from '../actions'
import { api } from '../api'
import { moduleName } from '../format'
import { t } from '../i18n'
import { useLive } from '../live'
import { lock } from '../lock'
import { pages } from '../nav'
import { pages as settingsPages, place } from '../settings/menu'
import { label } from '../settings/words'
import type { Apps, Devices, KanbanFound, Renewals, Setting, Source } from '../types'
import { Icon, type IconName } from '../ui/icons'
import { Modal } from '../ui/kit'

type Command = { id: string; name: string; group: string; icon: IconName; run: () => void }

export default function Palette({ go, close, hasPin, reloadAuth }: { go: (to: string) => void; close: () => void; hasPin: boolean; reloadAuth: () => void }) {
  const devices = useLive<Devices>('/api/m/devices/list')
  const apps = useLive<Apps>('/api/m/apps/list')
  const renewals = useLive<Renewals>('/api/m/renewal/list')

  const cards = useLive<KanbanFound>('/api/m/kanban/find')
  const settings = useLive<Setting[]>('/api/settings')

  const all: Command[] = [
    ...pages.map((n) => ({ id: n.to, name: t('palette.open', { page: t(n.label) }), group: n.section ? t(n.section) : t('palette.pages'), icon: n.icon, run: () => go(n.to) })),
    ...settingsPages.map((p) => ({ id: p.to, name: t('palette.open', { page: t(p.label) }), group: `${t('nav.settings')}, ${t(`nav.set.${p.group}`)}`, icon: 'set' as const, run: () => go(p.to) })),
    ...(settings.data ?? []).map((s) => ({ id: s.key, name: label(s.key), group: t('nav.settings'), icon: 'set' as const, run: () => go(place(s.key)) })),
    ...(apps.data?.monitors ?? []).map((m) => ({ id: `app:${m.id}`, name: m.name, group: moduleName('apps'), icon: 'pulse' as const, run: () => go(`/apps?a=${m.id}`) })),
    ...(devices.data?.nodes ?? []).map((n) => ({ id: `node:${n.name}`, name: n.name, group: t('palette.devices'), icon: 'dev' as const, run: () => go(`/devices?n=${encodeURIComponent(n.name)}`) })),
    ...(renewals.data?.items ?? []).map((i) => ({ id: `renewal:${i.id}`, name: i.name, group: moduleName('renewal'), icon: 'ren' as const, run: () => go('/renewal') })),
    ...(cards.data?.cards ?? []).map((c) => ({ id: `card:${c.id}`, name: c.title, group: c.board, icon: 'board' as const, run: () => go(`/kanban?b=${c.board_id}&c=${c.id}`) })),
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
  // The visible words take part in matching, so typing in either language of the UI works.
  const value = (c: Command) => `${c.group}: ${c.name} (${c.id})`

  return (
    <Modal title={t('palette.title')} className="palette" hideTitle onClose={close}>
      <CommandMenu loop onAction={(v) => { const c = all.find((x) => value(x) === v); if (c) { close(); c.run() } }}>
        <div className="paletteinput">
          <Icon name="search" />
          <CommandInput autoFocus aria-label={t('palette.label')} placeholder={t('palette.placeholder')} />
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
