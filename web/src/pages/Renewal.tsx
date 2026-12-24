import { useState, type FormEvent } from 'react'
import { send } from '../actions'
import { date } from '../format'
import { useLive } from '../live'
import type { Renewal as Item, Renewals } from '../types'
import { TextField } from '../ui/form'
import { Icon } from '../ui/icons'
import { Picker } from '../ui/picker'
import { Card, Confirm, Empty, Load, Modal, Status } from '../ui/kit'
import { Button } from '../ui/button'

const cycles = { once: 'Sekali', monthly: 'Bulanan', yearly: 'Tahunan' }
const empty = { id: 0, name: '', due: '', cycle: 'monthly' as Item['cycle'], amount: '', days: 0 }

function Form({ item, onClose }: { item: Item; onClose: () => void }) {
  const [form, setForm] = useState(item)
  const set = (k: 'name' | 'due' | 'amount' | 'cycle') => (v: string) => setForm((f) => ({ ...f, [k]: v }))
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const ok = item.id ? await send(`/api/m/renewal/items/${item.id}`, 'PUT', form) : await send('/api/m/renewal/items', 'POST', form)
    if (ok) onClose()
  }
  return (
    <Modal title={item.id ? 'Ubah tanggal' : 'Tambah tanggal'} onClose={onClose}>
      <form onSubmit={submit}>
        <TextField label="Nama" value={form.name} onChange={set('name')} required autoFocus />
        <TextField label="Jatuh tempo" type="date" value={form.due} onChange={set('due')} required />
        <Picker label="Siklus" value={form.cycle} onChange={set('cycle')} options={[['monthly', 'Bulanan'], ['yearly', 'Tahunan'], ['once', 'Sekali']]} />
        <TextField label="Biaya, opsional" value={form.amount} onChange={set('amount')} />
        <div className="row end"><Button type="button" className="btn" onClick={onClose}>Batal</Button><Button type="submit" className="primary">Simpan</Button></div>
      </form>
    </Modal>
  )
}

export default function Renewal() {
  const q = useLive<Renewals>('/api/m/renewal/list')
  const [editing, setEditing] = useState<Item | null>(null)
  const [removing, setRemoving] = useState<Item | null>(null)
  return (
    <>
      <div className="headline">
        <div><h1>Renewal</h1><p className="m">Domain dan langganan, diisi manual. Orbit tidak pernah membayar apa pun.</p></div>
        <Button type="button" className="primary" onClick={() => setEditing(empty)}><Icon name="plus" size={16} />Tambah</Button>
      </div>
      <Load q={q}>
        {({ items }) => (
          <Card title="Jadwal" note={`${items.length} tanggal, 7 hari ke depan masuk daftar perhatian`}>
            {!items.length && <Empty>Belum ada tanggal yang dicatat.</Empty>}
            <ul className="list">
              {items.map((i) => (
                <li key={i.id}>
                  <div>
                    <Status s={i.days <= 0 ? 'danger' : i.days <= 7 ? 'warn' : 'ok'} label={i.name} />
                    <p className="m">{date(i.due)} · {i.days < 0 ? `lewat ${-i.days} hari` : i.days === 0 ? 'hari ini' : `${i.days} hari lagi`} · {cycles[i.cycle]}{i.amount && ` · ${i.amount}`}</p>
                  </div>
                  <div className="row">
                    {i.cycle !== 'once' && <Button type="button" className="btn small" onClick={() => send(`/api/m/renewal/items/${i.id}/renew`, 'POST', undefined, 'Diperpanjang satu siklus.')}>Sudah diperpanjang</Button>}
                    <Button type="button" className="btn small" onClick={() => setEditing(i)}>Ubah</Button>
                    <Button type="button" className="btn small" onClick={() => setRemoving(i)}>Hapus</Button>
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </Load>
      {editing && <Form item={editing} onClose={() => setEditing(null)} />}
      {removing && <Confirm title={`Hapus ${removing.name}?`} text="Tanggal ini dihapus dari Orbit. Tidak bisa dibatalkan." action="Hapus" onClose={() => setRemoving(null)} onYes={() => send(`/api/m/renewal/items/${removing.id}`, 'DELETE', undefined, 'Dihapus.')} />}
    </>
  )
}
