// Tailnet devices that have no Orbit Link yet. Tailscale only says they exist: to work on
// cards, a device needs Orbit Link paired on it, which only its owner can do there.
import { lazy, Suspense, useState } from 'react'
import { t } from '../i18n'
import { useLive } from '../live'
import type { Devices } from '../types'
import { Button } from '../ui/button'
import { Card } from '../ui/kit'
import { ExtLink } from '../ui/link'

const MachineForm = lazy(() => import('./MachineForm'))

const DOWNLOAD = 'https://github.com/adityahimaone/orbit/actions/workflows/release.yml'
const SERVER = '# unpack the download, then on the server\nsudo ./install-link.sh ./orbit-link\n# it prints the public key'
const DESKTOP = 'orbit-link setup    # prints the public key\norbit-link install  # after adding it here'
/** Phones and TVs can not run it, and office machines must not. */
const NEVER = /^(ios|android|tvos)$/i
const OFFICE = /fast-?8|gadjian|hadirr|baktiku/i

export default function Unlinked({ machines }: { machines: { name: string; host?: string }[] }) {
  const q = useLive<Devices>('/api/m/devices/list')
  const [adding, setAdding] = useState<{ name: string; commands: string } | null>(null)
  const linked = new Set(machines.flatMap((m) => [m.name.toLowerCase(), m.host ?? '']))
  const rest = q.data?.nodes.filter((n) => !linked.has(n.name.toLowerCase()) && !linked.has(n.host?.toLowerCase() || n.name.toLowerCase()) && !NEVER.test(n.os) && !OFFICE.test(n.name)) ?? []
  return (
    <Card title={t('kanban.machines.without')} note={t('kanban.machines.withoutNote')} actions={<Button type="button" className="btn small" onClick={() => setAdding({ name: '', commands: DESKTOP })}>{t('kanban.machines.other')}</Button>}>
      {rest.length > 0 && (
        <ul className="list">
          {rest.map((n) => (
            <li key={n.name} className="machinehead">
              <div>
                <p><strong>{n.name}</strong></p>
                <p className="m">{[n.os, t(n.online ? 'kanban.machines.online' : 'kanban.machines.offline')].join(' · ')}</p>
              </div>
              <Button type="button" className="btn small" aria-label={`${t('kanban.machines.install')}: ${n.name}`} onClick={() => setAdding({ name: n.name, commands: n.os.toLowerCase() === 'linux' ? SERVER : DESKTOP })}>{t('kanban.machines.install')}</Button>
            </li>
          ))}
        </ul>
      )}
      {adding && (
        <Suspense fallback={null}>
          <MachineForm name={adding.name} commands={adding.commands} onClose={() => setAdding(null)}>
            <p><ExtLink href={DOWNLOAD}>{t('kanban.machines.download')}</ExtLink></p>
          </MachineForm>
        </Suspense>
      )}
    </Card>
  )
}
