import { type FormEvent, useState } from 'react'
import { send } from '../actions'
import { t } from '../i18n'
import { Button } from '../ui/button'
import { TextArea, TextField } from '../ui/form'
import { Confirm, Modal } from '../ui/kit'
import { Picker } from '../ui/picker'

export const EVERY = ['900', '3600', '21600', '86400', '0'] as const

/** Saves a tool that only reads together with its input, or changes a saved one. */
export default function ViewForm({ id, connection, tool, start, onClose }: { id?: string; connection: string; tool: string; start: { name: string; args: string; every: number }; onClose: () => void }) {
  const [name, setName] = useState(start.name)
  const [args, setArgs] = useState(start.args)
  const [every, setEvery] = useState(String(start.every))
  const [bad, setBad] = useState(false)
  const [removing, setRemoving] = useState(false)
  const base = '/api/m/tools/views'
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    let input: unknown
    try { input = JSON.parse(args.trim() || '{}') } catch { /* shown below */ }
    if (typeof input !== 'object' || input === null || Array.isArray(input)) return setBad(true)
    const b = { name, args: input, every: Number(every) }
    if (await (id ? send(`${base}/${id}`, 'PUT', b) : send(base, 'POST', { ...b, connection, tool }, t('views.saved')))) onClose()
  }
  if (id && removing) return <Confirm title={t('views.removeTitle', { name })} text={t('views.removeText')} action={t('common.delete')} onClose={() => setRemoving(false)} onYes={async () => { if (await send(`${base}/${id}`, 'DELETE', undefined, t('views.removed'))) onClose() }} />
  return (
    <Modal title={id ? t('tools.editTitle', { name: start.name }) : t('views.save')} onClose={onClose} className="wideform">
      <form onSubmit={submit}>
        <p className="m"><code>{connection}/{tool}</code></p>
        <div className="formgrid">
          <TextField label={t('common.name')} value={name} onChange={setName} maxLength={60} required autoFocus />
          <Picker label={t('views.every')} value={every} onChange={setEvery} options={EVERY.map((x) => [x, t(`views.times.t${x}`)] as const)} />
          <div className="wide"><TextArea label={t('views.input')} placeholder={t('views.inputExample')} value={args} onChange={(v) => { setArgs(v); setBad(false) }} rows={5} /></div>
          {bad && <p className="note wide" role="alert">{t('views.badInput')}</p>}
          <p className="m wide">{t('views.formNote')}</p>
        </div>
        <div className="row end">
          {id && <Button type="button" className="btn danger" onClick={() => setRemoving(true)}>{t('common.delete')}</Button>}
          <Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" className="primary">{t('common.save')}</Button>
        </div>
      </form>
    </Modal>
  )
}
