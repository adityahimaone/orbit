import { lazy, Suspense, useState } from 'react'
import { send } from '../actions'
import { t } from '../i18n'
import type { Host } from '../terms'
import { Button } from '../ui/button'
import { Card } from '../ui/kit'
import { connect } from './connect'

export type { Host }

const StepUp = lazy(() => import('./StepUp'))

export default function Terminals({ hosts }: { hosts: Host[] }) {
  const [asking, setAsking] = useState<Host | null>(null)
  return (
    <Card title={t('net.term.heading')} note={t('net.term.note')}>
      <div className="row pad">
        {hosts.map((h) => <Button key={`${h.machine}/${h.id}`} type="button" className="btn" onClick={() => setAsking(h)}>{t('net.term.open', { name: h.id })}</Button>)}
        <Button type="button" className="danger" onClick={() => send('/api/m/devices/terminals', 'DELETE', undefined, t('net.term.closedAll'))}>{t('net.term.closeAll')}</Button>
      </div>
      {asking && <Suspense fallback={null}><StepUp title={t('net.term.open', { name: asking.id })} text={t('net.term.confirm')} onProof={(proof) => { setAsking(null); void connect(asking, proof) }} onClose={() => setAsking(null)} /></Suspense>}
    </Card>
  )
}
