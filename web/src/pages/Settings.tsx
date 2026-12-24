import { useCallback, useEffect, useState } from 'react'
import { api, register } from '../api'

type Mod = { id: string; enabled: boolean }

export default function Settings({ hasPin, reload }: { hasPin: boolean; reload: () => void }) {
  const [mods, setMods] = useState<Mod[]>([])
  const [pin, setPin] = useState('')
  const [note, setNote] = useState('')
  const load = useCallback(() => { api<Mod[]>('/api/modules').then(setMods, (e) => setNote(e.message)) }, [])
  useEffect(load, [load])
  const run = (p: Promise<unknown>, ok: string) => p.then(() => { setNote(ok); load(); reload() }, (e) => setNote(e.message))

  const theme = () => {
    const next = document.documentElement.dataset.th === 'malam' ? 'siang' : 'malam'
    document.documentElement.dataset.th = next
    localStorage.setItem('orbit.theme', next)
  }

  return (
    <>
      <h1>Pengaturan</h1>
      <p role="status" className="m">{note}</p>
      <section className="card pad">
        <h2>Modul</h2>
        {mods.map((m) => (
          <label className="switch" key={m.id}>
            <input type="checkbox" checked={m.enabled} onChange={(e) => run(api(`/api/modules/${m.id}`, 'PUT', { enabled: e.target.checked }), 'Modul diperbarui.')} />
            {m.id}
          </label>
        ))}
      </section>
      <form className="card pad" onSubmit={(e) => { e.preventDefault(); run(api('/api/auth/pin', 'POST', { pin }), 'PIN disimpan.'); setPin('') }}>
        <h2>{hasPin ? 'Ganti PIN' : 'Buat PIN'}</h2>
        <p className="m">Membuka layar yang terkunci setelah diam 15 menit. PIN tidak bisa dipakai untuk login.</p>
        <label htmlFor="newpin">PIN baru, minimal 6 karakter</label>
        <input id="newpin" type="password" autoComplete="new-password" value={pin} onChange={(e) => setPin(e.target.value)} />
        <button className="primary" disabled={pin.length < 6}>Simpan PIN</button>
      </form>
      <section className="card pad row">
        <button className="btn" onClick={() => run(register(''), 'Passkey ditambahkan.')}>Tambah passkey perangkat ini</button>
        <button className="btn" onClick={theme}>Ganti tema</button>
        <button className="btn" onClick={() => api('/api/auth/logout', 'POST').then(reload, (e) => setNote(e.message))}>Keluar</button>
      </section>
    </>
  )
}
