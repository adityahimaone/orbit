import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { theme } from './actions'
import type { Auth } from './App'
import type { Item } from './format'
import type { Version } from './types'
import { bellWords, netWords, pageWords, settingsWords, t } from './i18n'
import { groupOfPath } from './groups'
import { useLive } from './live'
import { lock } from './lock'
import { Badge } from './Logo'
import { openCount } from './format'
import { entries, locate } from './nav'
import { Sidebar } from './Sidebar'
import { Button } from './ui/button'
import { Icon } from './ui/icons'
import { NavLink, SkipLink } from './ui/link'
import { Toasts } from './ui/toaster'
import { clearTerms, useTerms } from './terms'

const Dock = lazy(async () => { await netWords(); return import('./parts/Dock') })
const NavDrawer = lazy(() => import('./parts/NavDrawer'))
// It also finds single settings, so it needs their words.
const Bell = lazy(async () => { await Promise.all([bellWords(), pageWords()]); return import('./parts/Bell') })
const Palette = lazy(async () => { await Promise.all([settingsWords(), pageWords()]); return import('./parts/Palette') })

const onConnection = (f: () => void) => {
  addEventListener('online', f)
  addEventListener('offline', f)
  return () => { removeEventListener('online', f); removeEventListener('offline', f) }
}
const tabs = entries.filter((e) => ['hub', 'today', 'apps', 'devices'].includes(e.id))

export function Shell({ url, go, auth, reloadAuth, children }: { url: string; go: (p: string) => void; auth: Auth; reloadAuth: () => void; children: ReactNode }) {
  const [palette, setPalette] = useState(false)
  const [bell, setBell] = useState(false)
  const [bellUsed, setBellUsed] = useState(false)
  const notices = useLive<{ unread: number; actionable: number }>('/api/notices/count').data
  const unread = notices?.unread ?? 0
  const [more, setMore] = useState(false)
  const attention = useLive<Item[]>('/api/attention')
  const version = useLive<Version>('/api/version').data
  const shells = useTerms().list.length > 0
  // Locking or signing out takes this away, and the shells with it.
  useEffect(() => clearTerms, [])
  const online = useSyncExternalStore(onConnection, () => navigator.onLine)
  const main = useRef<HTMLElement>(null)
  const { entry, child } = locate(url)
  // The first page of a section already carries the section's name in the trail.
  const name = t(child?.label ?? entry.label)
  const page = `${entry.id} ${child?.to ?? ''}`
  const last = useRef(page)

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette(true) }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])

  // A route change names the tab and moves focus to the new page for keyboard and screen reader users.
  useEffect(() => {
    document.title = `${child ? `${name} · ${t(entry.label)}` : name} · Orbit`
    if (last.current !== page) main.current?.focus({ preventScroll: true })
    last.current = page
  }, [page, name])

  const count = (module?: string, also?: string) => (module ? openCount((attention.data ?? []).filter((i) => i.module === module || i.module === also)) : 0)
  const open = notices?.actionable ?? 0
  // The number on the icon of the installed app is the one of the bell.
  useEffect(() => {
    if (notices) void (open ? navigator.setAppBadge?.(open) : navigator.clearAppBadge?.())?.catch(() => {})
  }, [open, !!notices])
  const out = auth.has_pin ? t('nav.lockNow') : t('nav.signOut')
  const onLock = () => { void lock(auth.has_pin, reloadAuth) }
  const live = online && !attention.error
  // The panel is loaded on first use; then it stays, so that closing it gives the focus back to the bell.
  const bellButton = (
    <Button type="button" className="icon bellbtn" aria-label={[t('nav.notices'), open && t('nav.needsAttention', { count: open }), !!unread && t('nav.unread', { count: unread })].filter(Boolean).join(', ')} aria-haspopup="dialog" onClick={bellUsed ? undefined : () => { setBellUsed(true); setBell(true) }}>
      <Icon name="bell" />{open > 0 ? <span className="count" aria-hidden="true">{open > 99 ? '99+' : open}</span> : unread > 0 && <span className="count dotonly" aria-hidden="true" />}
    </Button>
  )

  return (
    <div className="shell">
      <SkipLink to="content">{t('app.skip')}</SkipLink>
      <Sidebar url={url} go={go} count={count} onSearch={() => setPalette(true)} onLock={onLock} hasPin={auth.has_pin} />

      <div className="column">
        <header className="topbar">
          <span className="narrow-only"><Badge size={28} /></span>
          <div className="crumbs">{child && <><span className="wide-only">{t(entry.label)}</span><span className="wide-only"><Icon name="right" size={12} /></span></>}<span>{name}</span></div>
          <span className="grow" />
          {auth.demo && <span className="chip">{t('app.demo')}</span>}
          <span className="chip wide-only" role="status"><i className={`beat${live ? '' : ' off'}`} aria-hidden="true" />{t(live ? 'nav.connected' : 'nav.disconnected')}</span>
          <Button type="button" className="icon narrow-only" aria-label={t('nav.search')} onClick={() => setPalette(true)}><Icon name="search" /></Button>
          {bellUsed ? <Suspense fallback={bellButton}><Bell go={go} open={bell} onOpenChange={setBell}>{bellButton}</Bell></Suspense> : bellButton}
          <Button type="button" className="icon" aria-label={t('nav.theme')} onClick={(e) => theme(undefined, e.currentTarget)}><Icon name="sun" /></Button>
          <Button type="button" className="icon wide-only" aria-label={out} onClick={onLock}><Icon name="lock" /></Button>
        </header>
        <main id="content" ref={main} tabIndex={-1} data-group={groupOfPath(url)}>
          {!online && <p role="status" className="banner">{t('app.offline')}</p>}
          {version?.stale && <p role="alert" className="banner">{t('app.stale', { commit: version.commit, latest: version.latest })}</p>}
          {children}
        </main>
        {shells && <Suspense fallback={null}><Dock /></Suspense>}
      </div>

      <nav className="tabbar" aria-label={t('app.bottomNav')}>
        {tabs.map((e) => (
          <NavLink key={e.id} to={e.to!} go={go} current={e === entry}>
            <Icon name={e.icon} size={22} />{t(e.label)}
            {count(e.module, e.also) > 0 && <span className="badge" aria-label={t('nav.needsAttention', { count: count(e.module, e.also) })}>{count(e.module, e.also)}</span>}
          </NavLink>
        ))}
        <Button type="button" aria-haspopup="dialog" aria-current={tabs.includes(entry) ? undefined : 'page'} onClick={() => setMore(true)}><Icon name="more" size={22} />{t('nav.more')}</Button>
      </nav>
      {more && <Suspense fallback={null}><NavDrawer url={url} go={(to) => { setMore(false); go(to) }} count={count} onClose={() => setMore(false)} onLock={onLock} hasPin={auth.has_pin} /></Suspense>}
      {palette && <Suspense fallback={null}><Palette go={go} close={() => setPalette(false)} hasPin={auth.has_pin} reloadAuth={reloadAuth} /></Suspense>}
      <Toasts />
    </div>
  )
}
