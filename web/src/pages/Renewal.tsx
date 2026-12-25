import { useEffect, useState, type FormEvent } from 'react'
import { send } from '../actions'
import type { PageProps } from '../App'
import { date } from '../format'
import { netWords, t } from '../i18n'
import { useLive } from '../live'
import { Rotations } from '../parts/Rotations'
import { VaultField, VaultLink } from '../parts/VaultLink'
import type { Renewal as Item, Renewals, Vault } from '../types'
import { Brand } from '../ui/brand'
import { Button } from '../ui/button'
import { DateField } from '../ui/date'
import { TextField } from '../ui/form'
import { Icon } from '../ui/icons'
import { Card, Confirm, Empty, Load, Modal, PageHeader, Status } from '../ui/kit'
import { Picker } from '../ui/picker'
import { type Row, Rows } from '../ui/plot'

const empty = { id: 0, name: '', due: '', cycle: 'monthly' as Item['cycle'], amount: '', days: 0, vault_url: '' }

function Form({ item, onClose }: { item: Item; onClose: () => void }) {
  const [form, setForm] = useState(item)
  const set = (k: 'name' | 'due' | 'amount' | 'cycle' | 'vault_url') => (v: string) => setForm((f) => ({ ...f, [k]: v }))
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const ok = item.id ? await send(`/api/m/renewal/items/${item.id}`, 'PUT', form) : await send('/api/m/renewal/items', 'POST', form)
    if (ok) onClose()
  }
  return (
    <Modal title={item.id ? t('renewal.editTitle') : t('renewal.addTitle')} onClose={onClose}>
      <form onSubmit={submit}>
        <TextField label={t('common.name')} value={form.name} onChange={set('name')} required autoFocus />
        <DateField label={t('renewal.due')} value={form.due} onChange={set('due')} required hint />
        <Picker label={t('renewal.cycle')} value={form.cycle} onChange={set('cycle')} options={[['monthly', t('renewal.monthly')], ['yearly', t('renewal.yearly')], ['once', t('renewal.once')]]} />
        <TextField label={t('renewal.amount')} value={form.amount} onChange={set('amount')} />
        <VaultField value={form.vault_url} onChange={set('vault_url')} />
        <div className="row end"><Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" className="primary" disabled={!form.due}>{t('common.save')}</Button></div>
      </form>
    </Modal>
  )
}

const relative = (days: number) => (days < 0 ? t('renewal.late', { count: -days }) : days === 0 ? t('renewal.today') : t('renewal.inDays', { count: days }))

/** Another page may hand over a name and a date; the owner still saves it. */
const handed = (url: string): Item | null => {
  const q = new URLSearchParams(url.split('?')[1])
  const name = q.get('add')
  return name ? { ...empty, name: name.slice(0, 100), due: /^\d{4}-\d{2}-\d{2}$/.test(q.get('due') ?? '') ? q.get('due')! : '', cycle: 'once' } : null
}

export default function Renewal({ url }: PageProps) {
  const q = useLive<Renewals>('/api/m/renewal/list')
  // Password reminders have a date too. Nothing shows when the Passwords module is off.
  const vault = useLive<Vault>('/api/m/vault/list')
  const [editing, setEditing] = useState<Item | null>(() => handed(url))
  const [removing, setRemoving] = useState<Item | null>(null)
  const [, setWords] = useState(0)
  useEffect(() => { void netWords().then(() => setWords((n) => n + 1)) }, [])
  return (
    <>
      <PageHeader title={t('nav.renewal')} lead={t('renewal.lead')}>
        <Button type="button" className="primary" onClick={() => setEditing(empty)}><Icon name="plus" size={16} />{t('common.add')}</Button>
      </PageHeader>
      <Load q={q}>
        {({ items }) => {
          const rotations = vault.data?.rotations ?? []
          const upcoming = [
            ...items.map((i) => ({ id: `item:${i.id}`, name: i.name, days: i.days })),
            ...rotations.map((r) => ({ id: `password:${r.id}`, name: r.label, days: r.days })),
          ].sort((a, b) => a.days - b.days)
          const rows = upcoming.map((u): Row => ({ id: u.id, name: u.name, value: Math.max(0, u.days), text: relative(u.days), mark: u.days <= 0 ? 'danger' : u.days <= 7 ? 'warn' : undefined }))

          return (
            <>
              {rows.length > 0 && (
                <Card title={t('net.viz.renewalTimeline')} note={t('net.viz.renewalWarnNote')}>
                  <div className="pageviz"><Rows rows={rows} label={t('net.viz.renewalRows', { count: rows.length })} mode="flow" limit={12} /></div>
                </Card>
              )}
              <Card title={t('renewal.schedule')} note={t('renewal.note', { count: items.length })}>
                {!items.length && <Empty>{t('renewal.empty')}</Empty>}
                <ul className="list">
                  {items.map((i) => (
                    <li key={i.id}>
                      <div>
                        <p><Brand name={i.name} mark /><Status s={i.days <= 0 ? 'danger' : i.days <= 7 ? 'warn' : 'ok'} label={i.name} /></p>
                        <p className="m">{date(i.due)} · {relative(i.days)} · {t(`renewal.${i.cycle}`)}{i.amount && ` · ${i.amount}`}</p>
                      </div>
                      <div className="row">
                        <VaultLink url={i.vault_url} />
                        {i.cycle !== 'once' && <Button type="button" className="btn small" onClick={() => send(`/api/m/renewal/items/${i.id}/renew`, 'POST', undefined, t('renewal.renewedToast'))}>{t('renewal.renewed')}</Button>}
                        <Button type="button" className="btn small" onClick={() => setEditing(i)}>{t('common.edit')}</Button>
                        <Button type="button" className="btn small danger" onClick={() => setRemoving(i)}>{t('common.delete')}</Button>
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
            </>
          )
        }}
      </Load>
      {!!vault.data?.rotations.length && <Rotations items={vault.data.rotations} />}
      {editing && <Form item={editing} onClose={() => setEditing(null)} />}
      {removing && <Confirm title={t('renewal.removeTitle', { name: removing.name })} text={t('renewal.removeText')} action={t('common.delete')} onClose={() => setRemoving(null)} onYes={() => send(`/api/m/renewal/items/${removing.id}`, 'DELETE', undefined, t('renewal.removed'))} />}
    </>
  )
}
