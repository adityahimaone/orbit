import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { api } from './api'
import { Gate } from './Gate'
import { forget } from './live'
import { Shell } from './Shell'
import { Skeleton } from './ui/kit'

const pages = {
  '/': lazy(() => import('./pages/Hub')),
  '/perangkat': lazy(() => import('./pages/Devices')),
  '/cloudflare': lazy(() => import('./pages/Cloudflare')),
  '/github': lazy(() => import('./pages/GitHub')),
  '/renewal': lazy(() => import('./pages/Renewal')),
  '/audit': lazy(() => import('./pages/Audit')),
  '/pengaturan': lazy(() => import('./pages/Settings')),
}

export type Auth = { authed: boolean; locked: boolean; has_passkey: boolean; has_pin: boolean; demo: boolean }

export function App() {
  const [auth, setAuth] = useState<Auth | null>(null)
  const [error, setError] = useState('')
  const [url, setUrl] = useState(location.pathname + location.search)

  const load = useCallback(() => {
    api<Auth>('/api/auth/state').then((a) => { if (!a.authed) forget(); setAuth(a); setError('') }, (e) => setError(e.message))
  }, [])

  useEffect(() => {
    load()
    const pop = () => setUrl(location.pathname + location.search)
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

  const go = (to: string) => { history.pushState(null, '', to); setUrl(to); scrollTo(0, 0) }
  const path = url.split('?')[0]
  const Page = pages[path as keyof typeof pages] ?? pages['/']
  return (
    <Shell path={path} go={go} auth={auth} reloadAuth={load}>
      <Suspense fallback={<Skeleton rows={6} />}>
        <Page go={go} url={url} hasPin={auth.has_pin} reloadAuth={load} />
      </Suspense>
    </Shell>
  )
}

export type PageProps = { go: (to: string) => void; url: string; hasPin: boolean; reloadAuth: () => void }
