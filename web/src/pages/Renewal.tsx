import { useState, type FormEvent } from 'react'
import { api } from '../api'
import { Renewals } from '../parts/views'
import { useLive, type Renewal as Data } from '../useLive'

const empty = { name: '', due: '', cycle: 'monthly', amount: '' }

export default function Renewal() {
  const { data, error, load } = useLive<Data>('/api/m/renewal/list')
  const [form, setForm] = useState(empty)
  const [note, setNote] = useState('')
  const run = (p: Promise<unknown>) => p.then(() => { setNote('Tersimpan.'); load() }, (e) => setNote(e.message))
  const add = (e: FormEvent) => {
    e.preventDefault()
    run(api('/api/m/renewal/items', 'POST', form).then(() => setForm(empty)))
  }
  const field = (k: keyof typeof empty) => ({ id: k, value: form[k], onChange: (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value }) })

  if (!data) return error ? <p role="alert">{error}</p> : <p className="m">Memuat</p>
  return (
    <>
      <h1>Renewal</h1>
      <p role="status" className="m">{error || note}</p>
      <section className="card"><Renewals items={data.items} edit={run} /></section>
      <form className="card pad" onSubmit={add}>
        <h2>Tambah tanggal</h2>
        <label htmlFor="name">Nama</label><input {...field('name')} required />
        <label htmlFor="due">Jatuh tempo</label><input type="date" {...field('due')} required />
        <label htmlFor="cycle">Siklus</label>
        <select {...field('cycle')}><option value="monthly">Bulanan</option><option value="yearly">Tahunan</option><option value="once">Sekali</option></select>
        <label htmlFor="amount">Biaya, opsional</label><input {...field('amount')} />
        <button className="primary">Simpan</button>
      </form>
    </>
  )
}
