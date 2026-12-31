import { type ComponentType, Fragment, lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { api } from './api'
import { Boundary } from './Boundary'
import { guard } from './guard'
import { browserWords, contextWords, costsWords, gatewayWords, dbWords, securityWords, jevWords, kanbanWords, lang, mailWords, netWords, officeWords, pageWords, pushWords, setLang, settingsWords, t, t3Words, todayWords, usageWords, useLang } from './i18n'
import { forget } from './live'
import { Mark } from './Logo'
import { canonical } from './nav'
import { Shell } from './Shell'
import { ErrorState, Skeleton } from './ui/kit'

/** A page arrives together with its words. */
const page = (load: () => Promise<{ default: ComponentType<PageProps> }>, ...words: (() => Promise<unknown>)[]) =>
  lazy(async () => (await Promise.all([load(), pageWords(), ...words.map((w) => w())]))[0])

const Gate = lazy(() => import('./Gate').then((m) => ({ default: m.Gate })))

const pages = {
  '/': page(() => import('./pages/Hub')),
  '/today': page(() => import('./pages/Today'), todayWords, pushWords),
  '/apps': page(() => import('./pages/Apps')),
  '/devices': page(() => import('./pages/Devices'), netWords),
  '/cloudflare': page(() => import('./pages/Cloudflare')),
  '/security': page(() => import('./pages/Security'), securityWords),
  '/github': page(() => import('./pages/GitHub')),
  '/context': page(() => import('./pages/Context'), contextWords),
  '/passwords': page(() => import('./pages/Vault')),
  '/renewal': page(() => import('./pages/Renewal')),
  '/office': page(() => import('./pages/Office'), officeWords),
  '/costs': page(() => import('./pages/Costs'), costsWords),
  '/gateway': page(() => import('./pages/Gateway'), gatewayWords),
  '/proof': page(() => import('./pages/Proof')),
  '/tools': page(() => import('./pages/Tools')),
  '/tools/callback': page(() => import('./pages/SignInDone')),
  '/t3code': page(() => import('./pages/T3'), t3Words),
  '/browser': page(() => import('./pages/Browser'), browserWords),
  '/kanban': page(() => import('./pages/Kanban'), kanbanWords),
  '/kanban/needs': page(() => import('./pages/Needs'), kanbanWords),
  '/kanban/timeline': page(() => import('./pages/Timeline'), kanbanWords),
  '/kanban/runs': page(() => import('./pages/Runs'), kanbanWords),
  '/kanban/workspaces': page(() => import('./pages/Workspaces'), kanbanWords),
  '/kanban/harness': page(() => import('./pages/Harness'), kanbanWords),
  '/usage': page(() => import('./pages/Usage'), usageWords),
  '/jev': page(() => import('./pages/Jev'), jevWords),
  '/mail': page(() => import('./pages/Mail'), mailWords),
  '/databases': page(() => import('./pages/Databases'), dbWords),
  '/logs': page(() => import('./pages/Logs')),
  '/settings': page(() => import('./pages/Settings'), settingsWords),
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
  if (!auth.authed) return <Suspense fallback={<main className="center" />}><Gate key={language} auth={auth} done={load} /></Suspense>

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
