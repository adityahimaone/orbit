import { useState, type FormEvent, type ReactNode } from 'react'
import { send } from '../actions'
import { t } from '../i18n'
import { Button } from '../ui/button'
import { TextField } from '../ui/form'
import { Modal } from '../ui/kit'

const COMMANDS = '# server\nsudo -u orbit-link orbit-link key\n\n# Mac, Windows\norbit-link setup'

/** Adds a computer by its public key. The private key never leaves that computer. */
export default function MachineForm({ onClose, name: given = '', commands = COMMANDS, children }: { onClose: () => void; name?: string; commands?: string; children?: ReactNode }) {
  const [name, setName] = useState(given)
  const [key, setKey] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (await send('/api/m/tools/machines', 'POST', { name, key }, t('machines.added'))) onClose()
  }
  return (
    <Modal title={t('machines.add')} onClose={onClose} className="wideform">
      <form onSubmit={submit}>
        <p>{t('machines.steps')}</p>
        {children}
        <pre className="definition">{commands}</pre>
        <div className="formgrid">
          <TextField label={t('common.name')} value={name} onChange={setName} maxLength={60} required autoFocus={!given} />
          <TextField label={t('machines.key')} value={key} onChange={(v) => setKey(v.trim())} pattern="[A-Za-z0-9_\-]{43}" maxLength={43} required autoComplete="off" spellCheck={false} />
          <p className="m wide">{t('machines.keyNote')}</p>
        </div>
        <div className="row end">
          <Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" className="primary">{t('machines.add')}</Button>
        </div>
      </form>
    </Modal>
  )
}
