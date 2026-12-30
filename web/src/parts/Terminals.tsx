import { lazy, Suspense, useState } from 'react'
import { send } from '../actions'
import { t } from '../i18n'
import { useLocked } from '../locks'
import type { Host } from '../terms'
import { Button } from '../ui/button'
import { Icon } from '../ui/icons'
import { connect } from './openShell'

export type { Host }

const StepUp = lazy(() => import('./StepUp'))

export default function Terminals({ hosts }: { hosts: Host[] }) {
  const [asking, setAsking] = useState<Host | null>(null)
  const locked = useLocked('devices.terminal')
  return (
    <div className="termbar">
      <div className="row">
        {hosts.map((h) => <Button key={`${h.machine}/${h.id}`} type="button" className="primary termopen" onClick={() => { if (locked) setAsking(h); else void connect(h) }}><Icon name="terminal" size={16} />{hosts.length === 1 ? t('net.term.shell') : t('net.term.open', { name: h.id })}</Button>)}
      </div>
      <p className="m">{t('net.term.note')}</p>
      <Button type="button" className="btn danger small termclose" onClick={() => send('/api/m/devices/terminals', 'DELETE', undefined, t('net.term.closedAll'))}>{t('net.term.closeAll')}</Button>
      {asking && <Suspense fallback={null}><StepUp title={t('net.term.open', { name: asking.id })} text={t('net.term.confirm')} onProof={(proof) => { setAsking(null); void connect(asking, proof) }} onClose={() => setAsking(null)} /></Suspense>}
    </div>
  )
}
