import { useState, type FormEvent } from 'react'
import type { Auth } from './App'
import { api, login, register } from './api'
import { t } from './i18n'
import { Logo } from './Logo'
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
      setError(err instanceof Error && err.name === 'NotAllowedError' ? t('gate.cancelled') : (err as Error).message)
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
        <h1>{locked ? t('gate.locked') : auth.has_passkey ? t('gate.signIn') : t('gate.enroll')}</h1>
        {locked ? (
          <form onSubmit={run(() => api('/api/auth/unlock', 'POST', { pin: value }))}>
            <SecretField label={t('gate.pin')} autoFocus value={value} onChange={setValue} />
            <Button type="submit" className="primary" disabled={busy || value.length < 6}>{t('gate.unlock')}</Button>
            <Button type="button" className="btn" disabled={busy} onClick={() => run(login)()}>{t('gate.usePasskey')}</Button>
          </form>
        ) : auth.has_passkey ? (
          <Button className="primary" disabled={busy} onClick={() => run(login)()}>{t('gate.continue')}</Button>
        ) : (
          <form onSubmit={run(() => register(value.trim()))}>
            <p className="m">{t('gate.hint')}</p>
            <TextField label={t('gate.code')} autoComplete="off" autoFocus value={value} onChange={setValue} />
            <Button type="submit" className="primary" disabled={busy || !value.trim()}>{t('gate.register')}</Button>
          </form>
        )}
        {error && <p role="alert" className="err">{error}</p>}
      </div>
    </main>
  )
}
