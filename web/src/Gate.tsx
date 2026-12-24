import { useState, type FormEvent } from 'react'
import type { Auth } from './App'
import { api, login, register } from './api'
import { Logo } from './Shell'

export function Gate({ auth, done }: { auth: Auth; done: () => void }) {
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const run = (action: () => Promise<unknown>) => async (e?: FormEvent) => {
    e?.preventDefault()
    setBusy(true)
    setError('')
    try {
      await action()
      done()
    } catch (err) {
      setError(err instanceof Error && err.name === 'NotAllowedError' ? 'Passkey dibatalkan.' : (err as Error).message)
      setValue('')
      done()
    } finally {
      setBusy(false)
    }
  }

  const locked = auth.locked && auth.has_pin
  return (
    <main className="center">
      <div className="gate">
        <Logo />
        <h1>{locked ? 'Orbit terkunci' : auth.has_passkey ? 'Masuk ke Orbit' : 'Daftarkan passkey pertama'}</h1>
        {locked ? (
          <form onSubmit={run(() => api('/api/auth/unlock', 'POST', { pin: value }))}>
            <label htmlFor="pin">PIN</label>
            <input id="pin" type="password" autoComplete="off" autoFocus value={value} onChange={(e) => setValue(e.target.value)} />
            <button className="primary" disabled={busy || value.length < 6}>Buka kunci</button>
            <button type="button" className="btn" disabled={busy} onClick={() => run(login)()}>Pakai passkey</button>
          </form>
        ) : auth.has_passkey ? (
          <button className="primary" disabled={busy} onClick={() => run(login)()}>Lanjut dengan passkey</button>
        ) : (
          <form onSubmit={run(() => register(value.trim()))}>
            <label htmlFor="code">Kode sekali pakai dari server</label>
            <p className="m">Jalankan <code>orbit bootstrap</code> di server, lalu tempel kodenya.</p>
            <input id="code" autoComplete="off" autoFocus value={value} onChange={(e) => setValue(e.target.value)} />
            <button className="primary" disabled={busy || !value.trim()}>Daftarkan passkey</button>
          </form>
        )}
        {error && <p role="alert" className="err">{error}</p>}
      </div>
    </main>
  )
}
