import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { theme } from './actions'
import type { Auth } from './App'
import type { Item } from './format'
import { t } from './i18n'
import { useLive } from './live'
import { lock } from './lock'
import { Logo } from './Logo'
import { nav } from './nav'
import { Button } from './ui/button'
import { Icon } from './ui/icons'
import { NavLink, SkipLink } from './ui/link'
import { Scroll } from './ui/scroll'
import { Toasts } from './ui/toaster'

// Only the collapsed sidebar needs tooltips, so their positioning code loads with it.
const Tip = lazy(() => import('./ui/tooltip').then((m) => ({ default: m.Tip })))
const MoreSheet = lazy(() => import('./parts/MoreSheet'))
const Palette = lazy(() => import('./parts/Palette'))

const onConnection = (f: () => void) => {
  addEventListener('online', f)
  addEventListener('offline', f)
  return () => { removeEventListener('online', f); removeEventListener('offline', f) }
}

export function Shell({ path, go, auth, reloadAuth, children }: { path: string; go: (p: string) => void; auth: Auth; reloadAuth: () => void; children: ReactNode }) {
  const [mini, setMini] = useState(() => localStorage.getItem('orbit.nav') === 'mini')
  const [palette, setPalette] = useState(false)
  const [more, setMore] = useState(false)
  const attention = useLive<Item[]>('/api/attention')
  const online = useSyncExternalStore(onConnection, () => navigator.onLine)
  const main = useRef<HTMLElement>(null)
  const last = useRef(path)
  const current = nav.find((n) => n.to === path || path.startsWith(`${n.to}/`)) ?? nav[0]

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette(true) }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])

  // A route change names the tab and moves focus to the new page for keyboard and screen reader users.
  useEffect(() => {
    document.title = `${t(current.label)} · Orbit`
    if (last.current !== path) main.current?.focus({ preventScroll: true })
    last.current = path
  }, [path, current])

  const to = (target: string) => { setMore(false); go(target) }
  const count = (module?: string) => (module ? (attention.data ?? []).filter((i) => i.module === module).length : 0)
  const item = (n: (typeof nav)[number]) => {
    const link = (
      <NavLink key={n.to} className="navlink" to={n.to} go={to} current={path === n.to}>
        <Icon name={n.icon} /><span className="t">{t(n.label)}</span>
        {count(n.module) > 0 && <span className="badge t" aria-label={t('nav.needsAttention', { count: count(n.module) })}>{count(n.module)}</span>}
      </NavLink>
    )
    return mini ? <Suspense key={n.to} fallback={link}><Tip side="right" text={t(n.label)}>{link}</Tip></Suspense> : link
  }
  const tabs = nav.filter((n) => ['/', '/devices', '/cloudflare', '/renewal'].includes(n.to))
  const out = auth.has_pin ? t('nav.lockNow') : t('nav.signOut')

  return (
    <div className="shell">
      <SkipLink to="content">{t('app.skip')}</SkipLink>
      <nav className={`side${mini ? ' mini' : ''}`} aria-label={t('app.mainNav')}>
        <Logo />
        <Scroll label={t('app.mainNav')} className="sidescroll">
          {(['monitor', 'manage'] as const).map((g) => (
            <div key={g} className="navgroup">
              <p className="eyebrow t">{t(`nav.${g}`)}</p>
              {nav.filter((n) => n.group === g).map(item)}
            </div>
          ))}
        </Scroll>
        <div className="session t">
          <strong><Icon name="lock" size={16} />{t('nav.session')}</strong>
          <p className="m">{t('nav.autoLock')}</p>
          <Button type="button" className="btn small" onClick={() => lock(auth.has_pin, reloadAuth)}>{out}</Button>
        </div>
      </nav>

      <div className="column">
        <header className="topbar">
          <Button type="button" className="icon wide-only" aria-label={mini ? t('nav.expand') : t('nav.collapse')} aria-expanded={!mini} onClick={() => { setMini(!mini); localStorage.setItem('orbit.nav', mini ? '' : 'mini') }}><Icon name="side" /></Button>
          <span className="crumb wide-only">{t(current.label)}</span>
          <span className="narrow-only"><Logo /></span>
          {auth.demo && <span className="chip">{t('app.demo')}</span>}
          <span className="grow" />
          <Button type="button" className="search" aria-keyshortcuts="Control+K Meta+K" onClick={() => setPalette(true)}>
            <Icon name="search" size={16} /><span>{t('nav.search')}</span><kbd className="wide-only">Ctrl K</kbd>
          </Button>
          <Button type="button" className="icon" aria-label={t('nav.theme')} onClick={() => theme()}><Icon name="sun" /></Button>
        </header>
        <main id="content" ref={main} tabIndex={-1}>
          {!online && <p role="status" className="banner">{t('app.offline')}</p>}
          {children}
        </main>
      </div>

      <nav className="tabbar" aria-label={t('app.bottomNav')}>
        {tabs.map((n) => (
          <NavLink key={n.to} to={n.to} go={to} current={path === n.to}>
            <Icon name={n.icon} size={22} />{t(n.label)}
            {count(n.module) > 0 && <span className="badge" aria-label={t('nav.needsAttention', { count: count(n.module) })}>{count(n.module)}</span>}
          </NavLink>
        ))}
        <Button type="button" aria-current={tabs.some((n) => n.to === path) ? undefined : 'page'} onClick={() => setMore(true)}><Icon name="more" size={22} />{t('nav.more')}</Button>
      </nav>
      {more && (
        <Suspense fallback={null}>
          <MoreSheet onClose={() => setMore(false)}>
            {nav.filter((n) => !tabs.includes(n)).map((n) => (
              <NavLink key={n.to} className="navlink" to={n.to} go={to} current={path === n.to}><Icon name={n.icon} /><span className="t">{t(n.label)}</span></NavLink>
            ))}
            <Button type="button" className="navlink" onClick={() => lock(auth.has_pin, reloadAuth)}><Icon name="lock" />{out}</Button>
          </MoreSheet>
        </Suspense>
      )}
      {palette && <Suspense fallback={null}><Palette go={go} close={() => setPalette(false)} hasPin={auth.has_pin} reloadAuth={reloadAuth} /></Suspense>}
      <Toasts />
    </div>
  )
}
