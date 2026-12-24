import { Fragment, lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { api } from './api'
import { Boundary } from './Boundary'
import { Gate } from './Gate'
import { lang, setLang, t, useLang } from './i18n'
import { forget } from './live'
import { Shell } from './Shell'
import { ErrorState, Skeleton } from './ui/kit'

const pages = {
  '/': lazy(() => import('./pages/Hub')),
  '/apps': lazy(() => import('./pages/Apps')),
  '/devices': lazy(() => import('./pages/Devices')),
  '/cloudflare': lazy(() => import('./pages/Cloudflare')),
  '/github': lazy(() => import('./pages/GitHub')),
  '/passwords': lazy(() => import('./pages/Vault')),
  '/renewal': lazy(() => import('./pages/Renewal')),
  '/tools': lazy(() => import('./pages/Tools')),
  '/tools/callback': lazy(() => import('./pages/SignInDone')),
  '/logs': lazy(() => import('./pages/Logs')),
  '/settings': lazy(() => import('./pages/Settings')),
}

/** Addresses from before the UI spoke English stay valid as bookmarks. */
function canonical(url: string) {
  const [path, query] = url.split('?')
  if (path === '/audit') return '/logs?log=audit'
  const to = path === '/perangkat' ? '/devices' : path === '/pengaturan' ? '/settings' : ''
  return to ? `${to}${query ? `?${query}` : ''}` : url
}

export type Auth = { authed: boolean; locked: boolean; has_passkey: boolean; has_pin: boolean; demo: boolean }

export function App() {
  const language = useLang()
  const [auth, setAuth] = useState<Auth | null>(null)
  const [error, setError] = useState('')
  const [url, setUrl] = useState(() => {
    const here = location.pathname + location.search
    const to = canonical(here)
    if (to !== here) history.replaceState(null, '', to)
    return to
  })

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

  // The language saved on the account wins once signed in, so it follows to a new browser.
  useEffect(() => {
    if (!auth?.authed) return
    api<{ lang?: string }>('/api/prefs').then((p) => {
      if ((p.lang === 'en' || p.lang === 'id') && p.lang !== lang()) void setLang(p.lang)
    }, () => {})
  }, [auth?.authed])

  if (!auth) return <main className="center">{error ? <ErrorState message={error} retry={() => location.reload()} /> : <p className="m">{t('app.loading')}</p>}</main>
  if (!auth.authed) return <Gate key={language} auth={auth} done={load} />

  const go = (to: string) => { history.pushState(null, '', to); setUrl(to); scrollTo(0, 0) }
  const path = url.split('?')[0]
  const Page = pages[path as keyof typeof pages] ?? pages['/']
  return (
    <Fragment key={language}>
      <Shell path={path} go={go} auth={auth} reloadAuth={load}>
        <Boundary key={path}>
          <Suspense fallback={<Skeleton rows={6} />}>
            <Page go={go} url={url} hasPin={auth.has_pin} reloadAuth={load} />
          </Suspense>
        </Boundary>
      </Shell>
    </Fragment>
  )
}

export type PageProps = { go: (to: string) => void; url: string; hasPin: boolean; reloadAuth: () => void }
