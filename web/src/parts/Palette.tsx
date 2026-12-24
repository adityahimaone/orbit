import { Command as CommandMenu, CommandEmpty, CommandInput, CommandItem, CommandList } from '@ui-sdk/react/command'
import { act, theme } from '../actions'
import { api } from '../api'
import { useLive } from '../live'
import { lock, nav } from '../Shell'
import type { Devices, Renewals, Source } from '../types'
import { Icon, type IconName } from '../ui/icons'
import { Modal } from '../ui/kit'

type Command = { name: string; group: string; icon: IconName; run: () => void }

export default function Palette({ go, close, hasPin, reloadAuth }: { go: (to: string) => void; close: () => void; hasPin: boolean; reloadAuth: () => void }) {
  const devices = useLive<Devices>('/api/m/devices/list')
  const renewals = useLive<Renewals>('/api/m/renewal/list')

  const all: Command[] = [
    ...nav.map((n) => ({ name: `Buka ${n.label}`, group: 'Halaman', icon: n.icon, run: () => go(n.to) })),
    ...(devices.data?.nodes ?? []).map((n) => ({ name: n.name, group: 'Perangkat', icon: 'dev' as const, run: () => go(`/perangkat?n=${encodeURIComponent(n.name)}`) })),
    ...(renewals.data?.items ?? []).map((i) => ({ name: i.name, group: 'Renewal', icon: 'ren' as const, run: () => go('/renewal') })),
    { name: 'Ganti tema', group: 'Tampilan', icon: 'sun', run: () => theme() },
    { name: 'Atur widget Hub', group: 'Tampilan', icon: 'edit', run: () => go('/?edit=1') },
    {
      name: 'Ambil ulang semua sumber', group: 'Aksi', icon: 'sync', run: () => act(async () => {
        for (const s of await api<Source[]>('/api/sources')) if (s.enabled) await api(`/api/sources/${s.source}/refresh`, 'POST')
      }, 'Semua sumber diambil ulang.'),
    },
    { name: hasPin ? 'Kunci sekarang' : 'Keluar', group: 'Aksi', icon: 'lock', run: () => lock(hasPin, reloadAuth) },
  ]
  const id = (c: Command) => `${c.group}: ${c.name}`

  return (
    <Modal title="Cari atau jalankan" className="palette" hideTitle onClose={close}>
      <CommandMenu loop onAction={(value) => { const c = all.find((x) => id(x) === value); if (c) { close(); c.run() } }}>
        <div className="paletteinput">
          <Icon name="search" />
          <CommandInput autoFocus aria-label="Cari perintah" placeholder="Ketik halaman, perangkat, atau aksi" />
        </div>
        <CommandEmpty className="empty m">Tidak ada yang cocok.</CommandEmpty>
        <CommandList>
          {all.map((c) => (
            <CommandItem key={id(c)} value={id(c)}>
              <Icon name={c.icon} size={16} /><span>{c.name}</span><span className="m">{c.group}</span>
            </CommandItem>
          ))}
        </CommandList>
      </CommandMenu>
    </Modal>
  )
}
