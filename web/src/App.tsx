import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { api } from './api'
import { Gate } from './Gate'
import { Shell } from './Shell'

const Hub = lazy(() => import('./pages/Hub'))
const Devices = lazy(() => import('./pages/Devices'))
const Cloudflare = lazy(() => import('./pages/Cloudflare'))
const GitHub = lazy(() => import('./pages/GitHub'))
const Renewal = lazy(() => import('./pages/Renewal'))
const Settings = lazy(() => import('./pages/Settings'))

export type Auth = { authed: boolean; locked: boolean; has_passkey: boolean; has_pin: boolean; demo: boolean }

export function App() {
  const [auth, setAuth] = useState<Auth | null>(null)
  const [error, setError] = useState('')
  const [path, setPath] = useState(location.pathname)

  const load = useCallback(() => {
    api<Auth>('/api/auth/state').then((a) => { setAuth(a); setError('') }, (e) => setError(e.message))
  }, [])

  useEffect(() => {
    load()
    const pop = () => setPath(location.pathname)
    // Only real input keeps the session alive, at most once a minute.
    let last = 0
    const ping = () => {
      if (Date.now() - last < 60_000) return
      last = Date.now()
      api('/api/auth/ping', 'POST').catch(() => {})
    }
    addEventListener('popstate', pop)
    addEventListener('orbit:auth', load)
    addEventListener('pointerdown', ping)
    addEventListener('keydown', ping)
    return () => {
      removeEventListener('popstate', pop)
      removeEventListener('orbit:auth', load)
      removeEventListener('pointerdown', ping)
      removeEventListener('keydown', ping)
    }
  }, [load])

  if (!auth) return <main className="center">{error ? <p role="alert">{error}</p> : <p className="m">Memuat</p>}</main>
  if (!auth.authed) return <Gate auth={auth} done={load} />

  const go = (to: string) => { history.pushState(null, '', to); setPath(to) }
  const Page = { '/perangkat': Devices, '/cloudflare': Cloudflare, '/github': GitHub, '/renewal': Renewal, '/pengaturan': Settings }[path] ?? Hub
  return (
    <Shell path={path} go={go} demo={auth.demo}>
      <Suspense fallback={<p className="m">Memuat</p>}>
        <Page hasPin={auth.has_pin} reload={load} />
      </Suspense>
    </Shell>
  )
}
