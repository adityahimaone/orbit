import { useState, type FormEvent } from 'react'
import type { Auth } from './App'
import { api, login, register } from './api'
import { Logo } from './Shell'
import { SecretField, TextField } from './ui/form'
import { Button } from './ui/button'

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
            <SecretField label="PIN" autoFocus value={value} onChange={setValue} />
            <Button type="submit" className="primary" disabled={busy || value.length < 6}>Buka kunci</Button>
            <Button type="button" className="btn" disabled={busy} onClick={() => run(login)()}>Pakai passkey</Button>
          </form>
        ) : auth.has_passkey ? (
          <Button className="primary" disabled={busy} onClick={() => run(login)()}>Lanjut dengan passkey</Button>
        ) : (
          <form onSubmit={run(() => register(value.trim()))}>
            <p className="m">Buat kode dengan <code>node scripts/admin.mjs bootstrap</code>, lalu tempel di sini.</p>
            <TextField label="Kode sekali pakai" autoComplete="off" autoFocus value={value} onChange={setValue} />
            <Button type="submit" className="primary" disabled={busy || !value.trim()}>Daftarkan passkey</Button>
          </form>
        )}
        {error && <p role="alert" className="err">{error}</p>}
      </div>
    </main>
  )
}
