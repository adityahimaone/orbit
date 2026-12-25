import { lazy, Suspense, useState } from 'react'
import { act, send } from '../actions'
import { api, type Proof } from '../api'
import { t } from '../i18n'
import { Button } from '../ui/button'
import { Card } from '../ui/kit'

const Shell = lazy(() => import('./Terminal'))
const StepUp = lazy(() => import('./StepUp'))

export type Host = { machine: string; id: string; device: string }

export default function Terminals({ hosts }: { hosts: Host[] }) {
  const [open, setOpen] = useState<{ host: Host; ticket: string } | null>(null)
  const [asking, setAsking] = useState<Host | null>(null)
  const start = async (host: Host, proof: Proof) => {
    setAsking(null)
    let ticket = ''
    if (await act(async () => { ticket = (await api<{ ticket: string }>(`/api/m/devices/terminal/${host.machine}/${host.id}`, 'POST', { proof })).ticket }, t('net.term.opening'))) setOpen({ host, ticket })
  }
  return (
    <Card title={t('net.term.heading')} note={t('net.term.note')}>
      <div className="row pad">
        {hosts.map((h) => <Button key={`${h.machine}/${h.id}`} type="button" className="btn" onClick={() => setAsking(h)}>{t('net.term.open', { name: h.id })}</Button>)}
        <Button type="button" className="danger" onClick={() => send('/api/m/devices/terminals', 'DELETE', undefined, t('net.term.closedAll'))}>{t('net.term.closeAll')}</Button>
      </div>
      {asking && <Suspense fallback={null}><StepUp title={t('net.term.open', { name: asking.id })} text={t('net.term.confirm')} onProof={(proof) => start(asking, proof)} onClose={() => setAsking(null)} /></Suspense>}
      {open && <Suspense fallback={null}><Shell machine={open.host.machine} ticket={open.ticket} name={open.host.id} onClose={() => setOpen(null)} /></Suspense>}
    </Card>
  )
}
