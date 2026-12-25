// Turning a computer on and off through its plug. The commands live on the computer that runs
// orbit-link; this only names them.
import { useEffect, useState } from 'react'
import { send } from '../actions'
import { api } from '../api'
import { dateTime, number } from '../format'
import { locale, t } from '../i18n'
import { Button } from '../ui/button'
import { TextField } from '../ui/form'
import { Card, Confirm, ErrorState, Modal } from '../ui/kit'

export type Target = { machine: string; id: string; device: string; actions: ('on' | 'shutdown' | 'cut')[]; energy: boolean }
type Status = {
  busy: string
  live?: { switch?: boolean; power_w?: number }
  last?: { action: string; ok: boolean; at: number; output: string } | null
  energy?: { today_kwh?: number; total_kwh?: number; window_days?: number }
  tariff?: number
}

const KWH = 'kWh'
const watts = (v: number) => `${number(v)} W`
const energy = (v: number) => `${number(v)} ${KWH}`
const ACTION = { on: 'net.power.on', shutdown: 'net.power.shutdown', cut: 'net.power.cut' } as const

export default function Power({ target }: { target: Target }) {
  const path = `/api/m/devices/power/${target.machine}/${target.id}`
  const [status, setStatus] = useState<Status>()
  const [error, setError] = useState('')
  const [ask, setAsk] = useState<Target['actions'][number] | null>(null)
  const [typed, setTyped] = useState('')
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let on = true
    const load = () => {
      if (!document.hidden) api<Status>(path).then((s) => { if (on) { setStatus(s); setError('') } }, (e) => on && setError(e.message))
    }
    load()
    const timer = window.setInterval(load, 10_000)
    return () => { on = false; clearInterval(timer) }
  }, [path, tick])
  const run = async (action: string, confirm?: string) => {
    if (await send(`${path}/${action}`, 'POST', confirm === undefined ? {} : { confirm }, t('net.power.started'))) setTick((n) => n + 1)
  }
  const close = () => { setAsk(null); setTyped('') }
  const busy = !!status?.busy
  const live = error ? undefined : status?.live
  const kwh = status?.energy?.total_kwh
  const rupiah = kwh !== undefined && status?.tariff ? new Intl.NumberFormat(locale(), { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(kwh * status.tariff) : ''
  return (
    <Card title={t('net.power.title')} note={t('net.power.note')}>
      {error && <ErrorState message={error} stale={!!status} retry={() => setTick((n) => n + 1)} />}
      <dl>
        <dt>{t('net.power.plug')}</dt><dd>{live?.switch === undefined ? '—' : t(live.switch ? 'net.power.plugOn' : 'net.power.plugOff')}</dd>
        <dt>{t('net.power.draw')}</dt><dd>{live?.power_w === undefined ? '—' : watts(live.power_w)}</dd>
        {status?.energy?.today_kwh !== undefined && <><dt>{t('net.power.today')}</dt><dd>{energy(status.energy.today_kwh)}</dd></>}
        {kwh !== undefined && <><dt>{t('net.power.days', { days: status?.energy?.window_days ?? 7 })}</dt><dd>{[energy(kwh), rupiah].filter(Boolean).join(' · ')}</dd></>}
      </dl>
      <div className="row pad">
        {target.actions.map((a) => (
          <Button key={a} type="button" className={a === 'cut' ? 'danger' : 'btn'} disabled={busy || !!error} onClick={() => setAsk(a)}>{t(ACTION[a])}</Button>
        ))}
      </div>
      {busy && <p className="m pad">{t('net.power.busy')}</p>}
      {status?.last && (
        <div className="pad">
          <p className="m">{t(status.last.ok ? 'net.power.done' : 'net.power.failed', { at: dateTime(status.last.at) })}</p>
          {status.last.output && <pre className="sql">{status.last.output}</pre>}
        </div>
      )}
      {ask && ask !== 'cut' && <Confirm title={t(ACTION[ask])} text={t(ask === 'on' ? 'net.power.onText' : 'net.power.shutdownText', { name: target.device })} action={t(ACTION[ask])} safe={ask === 'on'} onYes={() => run(ask)} onClose={close} />}
      {ask === 'cut' && (
        <Modal title={t('net.power.cut')} onClose={close}>
          <p className="m">{t('net.power.cutText', { name: target.device })}</p>
          <TextField label={t('net.power.type', { name: target.device })} value={typed} onChange={setTyped} autoComplete="off" />
          <div className="row end">
            <Button type="button" className="btn" onClick={close}>{t('common.cancel')}</Button>
            <Button type="button" className="danger" disabled={typed.trim().toLowerCase() !== target.device.toLowerCase()} onClick={() => { close(); run('cut', typed) }}>{t('net.power.cut')}</Button>
          </div>
        </Modal>
      )}
    </Card>
  )
}
