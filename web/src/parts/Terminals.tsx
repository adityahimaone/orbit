import { lazy, Suspense, useState } from 'react'
import { act, send } from '../actions'
import { api } from '../api'
import { t } from '../i18n'
import { Button } from '../ui/button'
import { Card } from '../ui/kit'

const Shell = lazy(() => import('./Terminal'))

export type Host = { machine: string; id: string; device: string }

export default function Terminals({ hosts }: { hosts: Host[] }) {
  const [open, setOpen] = useState<{ host: Host; ticket: string } | null>(null)
  const start = async (host: Host) => {
    let ticket = ''
    if (await act(async () => { ticket = (await api<{ ticket: string }>(`/api/m/devices/terminal/${host.machine}/${host.id}`, 'POST')).ticket }, t('net.term.opening'))) setOpen({ host, ticket })
  }
  return (
    <Card title={t('net.term.heading')} note={t('net.term.note')}>
      <div className="row pad">
        {hosts.map((h) => <Button key={`${h.machine}/${h.id}`} type="button" className="btn" onClick={() => start(h)}>{t('net.term.open', { name: h.id })}</Button>)}
        <Button type="button" className="danger" onClick={() => send('/api/m/devices/terminals', 'DELETE', undefined, t('net.term.closedAll'))}>{t('net.term.closeAll')}</Button>
      </div>
      {open && <Suspense fallback={null}><Shell machine={open.host.machine} ticket={open.ticket} name={open.host.id} onClose={() => setOpen(null)} /></Suspense>}
    </Card>
  )
}
