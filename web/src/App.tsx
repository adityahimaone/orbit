import { Fragment, lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { api } from './api'
import { Boundary } from './Boundary'
import { Gate } from './Gate'
import { guard } from './guard'
import { kanbanWords, lang, netWords, setLang, settingsWords, t, t3Words, usageWords, useLang } from './i18n'
import { forget } from './live'
import { Mark } from './Logo'
import { canonical } from './nav'
import { Shell } from './Shell'
import { ErrorState, Skeleton } from './ui/kit'

const pages = {
  '/': lazy(() => import('./pages/Hub')),
  '/apps': lazy(() => import('./pages/Apps')),
  '/devices': lazy(async () => (await Promise.all([import('./pages/Devices'), netWords()]))[0]),
  '/cloudflare': lazy(() => import('./pages/Cloudflare')),
  '/github': lazy(() => import('./pages/GitHub')),
  '/passwords': lazy(() => import('./pages/Vault')),
  '/renewal': lazy(() => import('./pages/Renewal')),
  '/tools': lazy(() => import('./pages/Tools')),
  '/tools/callback': lazy(() => import('./pages/SignInDone')),
  '/t3code': lazy(async () => (await Promise.all([import('./pages/T3'), t3Words()]))[0]),
  '/kanban': lazy(async () => (await Promise.all([import('./pages/Kanban'), kanbanWords()]))[0]),
  '/kanban/runs': lazy(async () => (await Promise.all([import('./pages/Runs'), kanbanWords()]))[0]),
  '/kanban/harness': lazy(async () => (await Promise.all([import('./pages/Harness'), kanbanWords()]))[0]),
  '/usage': lazy(async () => (await Promise.all([import('./pages/Usage'), usageWords()]))[0]),
  '/logs': lazy(() => import('./pages/Logs')),
  '/settings': lazy(async () => (await Promise.all([import('./pages/Settings'), settingsWords()]))[0]),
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

  /** `covered`: the page may have to be locked, so it goes away when the server can not say. */
  const load = useCallback((covered = false) => (
    api<Auth>('/api/auth/state').then((a) => { if (!a.authed) forget(); setAuth(a); setError('') }, (e) => { if (covered) setAuth(null); setError(e.message) })
  ), [])

  useEffect(() => {
    void load()
    const pop = () => setUrl(location.pathname + location.search)
    const again = () => { void load() }
    const unguard = guard(() => load(true))
    addEventListener('popstate', pop)
    addEventListener('orbit:auth', again)
    return () => {
      removeEventListener('popstate', pop)
      removeEventListener('orbit:auth', again)
      unguard()
    }
  }, [load])

  // The language saved on the account wins once signed in, so it follows to a new browser.
  useEffect(() => {
    if (!auth?.authed) return
    api<{ lang?: string }>('/api/prefs').then((p) => {
      if ((p.lang === 'en' || p.lang === 'id') && p.lang !== lang()) void setLang(p.lang)
    }, () => {})
  }, [auth?.authed])

  if (!auth) return <main className="center">{error ? <ErrorState message={error} retry={() => location.reload()} /> : <span className="boot-mark" role="status" aria-label={t('app.loading')}><Mark size={44} spin /></span>}</main>
  if (!auth.authed) return <Gate key={language} auth={auth} done={load} />

  const go = (next: string) => { const to = canonical(next); history.pushState(null, '', to); setUrl(to); scrollTo(0, 0) }
  const path = url.split('?')[0]
  // A section keeps its pages in one component: /tools/agents and /tools/skills are both the MCP hub.
  const Page = pages[path as keyof typeof pages] ?? pages[`/${path.split('/')[1]}` as keyof typeof pages] ?? pages['/']
  return (
    <Fragment key={language}>
      <Shell url={url} go={go} auth={auth} reloadAuth={load}>
        <Boundary key={path.startsWith('/settings') ? '/settings' : path}>
          <Suspense fallback={<Skeleton rows={6} />}>
            <Page go={go} url={url} hasPin={auth.has_pin} reloadAuth={load} />
          </Suspense>
        </Boundary>
      </Shell>
    </Fragment>
  )
}

export type PageProps = { go: (to: string) => void; url: string; hasPin: boolean; reloadAuth: () => void }
