import { lazy, Suspense, useState, type FormEvent } from 'react'
import type { Auth } from './App'
import { api, login, register } from './api'
import { t } from './i18n'
import { Logo } from './Logo'
import { Button } from './ui/button'
import { Chevrons } from './ui/chevrons'
import { SecretField, TextField } from './ui/form'

const Scene = lazy(() => import('./parts/Scene'))

export function Gate({ auth, done }: { auth: Auth; done: () => void }) {
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [leaving, setLeaving] = useState(false)

  const run = (action: () => Promise<unknown>) => async (e?: FormEvent) => {
    e?.preventDefault()
    setBusy(true)
    setError('')
    try {
      await action()
      // The planet speeds up for a moment, then the app is there.
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        setLeaving(true)
        await new Promise((r) => setTimeout(r, 420))
      }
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
    <main className={`center gate${leaving ? ' leaving' : ''}`}>
      <Suspense fallback={null}><Scene view="gate" boost={leaving} /></Suspense>
      <div className="shade" />
      <header className="gatebar"><Logo size={30} />{auth.demo && <span className="chip">{t('app.demo')}</span>}</header>
      <div className="gatebody">
        <span className="tag">{t(locked ? 'gate.tagLocked' : 'gate.tag')}</span>
        <h1>{locked ? t('gate.locked') : auth.has_passkey ? t('gate.signIn') : t('gate.enroll')}</h1>
        <p className="lead">{t(locked ? 'gate.leadLocked' : auth.has_passkey ? 'gate.lead' : 'gate.hint')}</p>
        {locked ? (
          <form onSubmit={run(() => api('/api/auth/unlock', 'POST', { pin: value }))}>
            <SecretField label={t('gate.pin')} autoFocus value={value} onChange={setValue} />
            <div className="row">
              <Button type="submit" className="primary" disabled={busy || value.length < 6}>{t('gate.unlock')}<Chevrons /></Button>
              <Button type="button" className="white" disabled={busy} onClick={() => run(login)()}>{t('gate.usePasskey')}</Button>
            </div>
          </form>
        ) : auth.has_passkey ? (
          <Button className="primary" disabled={busy} onClick={() => run(login)()}>{t('gate.continue')}<Chevrons /></Button>
        ) : (
          <form onSubmit={run(() => register(value.trim()))}>
            <TextField label={t('gate.code')} autoComplete="off" autoFocus value={value} onChange={setValue} />
            <div className="row"><Button type="submit" className="primary" disabled={busy || !value.trim()}>{t('gate.register')}<Chevrons /></Button></div>
          </form>
        )}
        {error && <p role="alert" className="err">{error}</p>}
      </div>
    </main>
  )
}
