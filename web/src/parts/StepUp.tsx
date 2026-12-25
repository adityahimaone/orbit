// Asks who is at the screen before one action: a passkey, or the PIN. The answer goes with
// that one request and opens nothing else.
import { useState, type FormEvent } from 'react'
import { toast } from '../actions'
import { proveWithPasskey, type Proof } from '../api'
import { t } from '../i18n'
import { useLive } from '../live'
import type { Auth } from '../App'
import { Button } from '../ui/button'
import { TextField } from '../ui/form'
import { Modal } from '../ui/kit'

export default function StepUp({ title, text, onProof, onClose }: { title: string; text: string; onProof: (proof: Proof) => void; onClose: () => void }) {
  const auth = useLive<Auth>('/api/auth/state').data
  const [pin, setPin] = useState('')
  const passkey = async () => {
    try { onProof(await proveWithPasskey()) } catch (e) { toast(e instanceof Error && e.name === 'NotAllowedError' ? t('gate.cancelled') : (e as Error).message) }
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    onProof({ pin })
  }
  return (
    <Modal title={title} onClose={onClose}>
      <p className="m">{text}</p>
      <div className="row"><Button type="button" className="primary" onClick={passkey}>{t('confirm.passkey')}</Button></div>
      {auth?.has_pin && (
        <form onSubmit={submit} className="row">
          <TextField label={t('confirm.pin')} type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={setPin} minLength={6} maxLength={64} required />
          <Button type="submit" className="btn">{t('confirm.withPin')}</Button>
        </form>
      )}
      <div className="row end"><Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button></div>
    </Modal>
  )
}
