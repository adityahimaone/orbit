import { useState, type FormEvent } from 'react'
import { send } from '../actions'
import { date } from '../format'
import { t } from '../i18n'
import type { Rotation } from '../types'
import { Button } from '../ui/button'
import { DateField } from '../ui/date'
import { TextField } from '../ui/form'
import { Card, Confirm, Empty, Modal, Status } from '../ui/kit'
import { Picker } from '../ui/picker'
import { VaultLink } from './VaultLink'

const EVERY = [['3', 'rotate.every3'], ['6', 'rotate.every6'], ['12', 'rotate.every12'], ['0', 'renewal.once']] as const
const empty: Rotation = { id: 0, url: '', label: '', due: '', every: 6, days: 0 }
const relative = (days: number) => (days < 0 ? t('renewal.late', { count: -days }) : days === 0 ? t('renewal.today') : t('renewal.inDays', { count: days }))

function Form({ item, onClose }: { item: Rotation; onClose: () => void }) {
  const [form, setForm] = useState({ item: item.url, label: item.label, due: item.due, every: String(item.every) })
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }))
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const sent = { ...form, every: Number(form.every) }
    const ok = item.id ? await send(`/api/m/vault/rotations/${item.id}`, 'PUT', sent) : await send('/api/m/vault/rotations', 'POST', sent)
    if (ok) onClose()
  }
  return (
    <Modal title={t(item.id ? 'rotate.editTitle' : 'rotate.addTitle')} onClose={onClose}>
      <form onSubmit={submit}>
        <p className="m">{t('rotate.limits')}</p>
        <TextField label={t('rotate.item')} value={form.item} onChange={set('item')} required maxLength={500} autoComplete="off" autoFocus />
        <p className="m">{t('rotate.itemHint')}</p>
        <TextField label={t('rotate.label')} value={form.label} onChange={set('label')} required maxLength={40} autoComplete="off" />
        <p className="m">{t('rotate.labelHint')}</p>
        <DateField label={t('rotate.next')} value={form.due} onChange={set('due')} required hint />
        <Picker label={t('rotate.every')} value={form.every} onChange={set('every')} options={EVERY.map(([v, k]) => [v, t(k)] as const)} />
        <div className="row end"><Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" className="primary" disabled={!form.due}>{t('common.save')}</Button></div>
      </form>
    </Modal>
  )
}

/** Reminders to change the password of single items. Orbit knows their ID and the owner's own words. */
export function Rotations({ items }: { items: Rotation[] }) {
  const [editing, setEditing] = useState<Rotation | null>(null)
  const [removing, setRemoving] = useState<Rotation | null>(null)
  return (
    <>
      <Card title={t('rotate.title')} note={t('rotate.note')} actions={<Button type="button" className="btn small" onClick={() => setEditing(empty)}>{t('common.add')}</Button>}>
        {!items.length && <Empty>{t('rotate.empty')}</Empty>}
        <ul className="list">
          {items.map((i) => (
            <li key={i.id}>
              <div>
                <Status s={i.days < 0 ? 'danger' : i.days <= 7 ? 'warn' : 'ok'} label={i.label} />
                <p className="m">{date(i.due)} · {relative(i.days)} · {t(EVERY.find(([v]) => Number(v) === i.every)![1])}</p>
              </div>
              <div className="row">
                <VaultLink url={i.url} />
                <Button type="button" className="btn small" onClick={() => send(`/api/m/vault/rotations/${i.id}/done`, 'POST', undefined, t(i.every ? 'rotate.moved' : 'rotate.removed'))}>{t('rotate.done')}</Button>
                <Button type="button" className="btn small" onClick={() => setEditing(i)}>{t('common.edit')}</Button>
                <Button type="button" className="btn small danger" onClick={() => setRemoving(i)}>{t('common.delete')}</Button>
              </div>
            </li>
          ))}
        </ul>
      </Card>
      {editing && <Form item={editing} onClose={() => setEditing(null)} />}
      {removing && <Confirm title={t('renewal.removeTitle', { name: removing.label })} text={t('rotate.removeText')} action={t('common.delete')} onClose={() => setRemoving(null)} onYes={() => send(`/api/m/vault/rotations/${removing.id}`, 'DELETE', undefined, t('rotate.removed'))} />}
    </>
  )
}
