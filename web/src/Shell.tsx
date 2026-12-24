import { lazy, Suspense, useEffect, useState, type MouseEvent, type ReactNode } from 'react'
import { api } from './api'
import { theme } from './actions'
import type { Auth } from './App'
import type { Item } from './format'
import { useLive } from './live'
import { Icon, type IconName } from './ui/icons'
import { Button } from './ui/button'
import { Toasts } from './ui/toaster'

const MoreSheet = lazy(() => import('./parts/MoreSheet'))
const Palette = lazy(() => import('./parts/Palette'))

export const Logo = () => (
  <span className="logo">
    <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
      <circle cx="11" cy="13" r="9" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M11 4a9 9 0 0 0 0 18c-3-2-4.500-5.500-4.500-9S8 6 11 4z" fill="currentColor" />
      <rect x="19" y="2" width="4" height="4" fill="currentColor" />
    </svg>
    <span className="t">Orbit</span>
  </span>
)

export const nav: { to: string; label: string; icon: IconName; module?: string; group: 'Pantau' | 'Kelola' }[] = [
  { to: '/', label: 'Hub', icon: 'home', group: 'Pantau' },
  { to: '/perangkat', label: 'Perangkat', icon: 'dev', module: 'devices', group: 'Pantau' },
  { to: '/cloudflare', label: 'Cloudflare', icon: 'cloud', module: 'cloudflare', group: 'Pantau' },
  { to: '/github', label: 'GitHub', icon: 'git', module: 'github', group: 'Pantau' },
  { to: '/renewal', label: 'Renewal', icon: 'ren', module: 'renewal', group: 'Pantau' },
  { to: '/audit', label: 'Audit', icon: 'log', group: 'Kelola' },
  { to: '/pengaturan', label: 'Pengaturan', icon: 'set', group: 'Kelola' },
]

export async function lock(hasPin: boolean, reloadAuth: () => void) {
  await api(hasPin ? '/api/auth/lock' : '/api/auth/logout', 'POST').catch(() => {})
  reloadAuth()
}

export function Shell({ path, go, auth, reloadAuth, children }: { path: string; go: (p: string) => void; auth: Auth; reloadAuth: () => void; children: ReactNode }) {
  const [mini, setMini] = useState(() => localStorage.getItem('orbit.nav') === 'mini')
  const [palette, setPalette] = useState(false)
  const [more, setMore] = useState(false)
  const attention = useLive<Item[]>('/api/attention')

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette(true) }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])

  const link = (to: string) => ({
    href: to,
    'aria-current': path === to ? ('page' as const) : undefined,
    onClick: (e: MouseEvent) => {
      if (e.metaKey || e.ctrlKey) return
      e.preventDefault()
      setMore(false)
      go(to)
    },
  })
  const count = (module?: string) => (module ? (attention.data ?? []).filter((i) => i.module === module).length : 0)
  const item = (n: (typeof nav)[number]) => (
    <a key={n.to} className="navlink" title={mini ? n.label : undefined} {...link(n.to)}>
      <Icon name={n.icon} /><span className="t">{n.label}</span>
      {count(n.module) > 0 && <span className="badge t" aria-label={`${count(n.module)} perlu perhatian`}>{count(n.module)}</span>}
    </a>
  )
  const tabs = nav.filter((n) => ['/', '/perangkat', '/cloudflare', '/renewal'].includes(n.to))

  return (
    <div className="shell">
      <a className="skip" href="#isi">Lewati menu</a>
      <nav className={`side${mini ? ' mini' : ''}`} aria-label="Menu utama">
        <Logo />
        {(['Pantau', 'Kelola'] as const).map((g) => (
          <div key={g} className="navgroup">
            <p className="m t">{g}</p>
            {nav.filter((n) => n.group === g).map(item)}
          </div>
        ))}
        <div className="session t">
          <strong><Icon name="lock" size={16} />Sesi passkey</strong>
          <p className="m">Terkunci otomatis setelah diam 15 menit.</p>
          <Button type="button" className="btn" onClick={() => lock(auth.has_pin, reloadAuth)}>{auth.has_pin ? 'Kunci sekarang' : 'Keluar'}</Button>
        </div>
      </nav>

      <div className="column">
        <div className="topbar">
          <Button type="button" className="icon wide-only" aria-label={mini ? 'Lebarkan menu' : 'Ciutkan menu'} onClick={() => { setMini(!mini); localStorage.setItem('orbit.nav', mini ? '' : 'mini') }}><Icon name="side" /></Button>
          <span className="crumb">{nav.find((n) => n.to === path)?.label ?? 'Hub'}</span>
          {auth.demo && <span className="chip">Data contoh</span>}
          <span className="grow" />
          <Button type="button" className="search" onClick={() => setPalette(true)}>
            <Icon name="search" size={16} /><span>Cari atau jalankan</span><kbd className="wide-only">Ctrl K</kbd>
          </Button>
          <Button type="button" className="icon" aria-label="Ganti tema" onClick={() => theme()}><Icon name="sun" /></Button>
        </div>
        <main id="isi">{children}</main>
      </div>

      <nav className="tabbar" aria-label="Menu bawah">
        {tabs.map((n) => (
          <a key={n.to} {...link(n.to)}>
            <Icon name={n.icon} size={22} />{n.label}
            {count(n.module) > 0 && <span className="badge">{count(n.module)}</span>}
          </a>
        ))}
        <Button type="button" onClick={() => setMore(true)}><Icon name="more" size={22} />Lainnya</Button>
      </nav>
      {more && (
        <Suspense fallback={null}>
          <MoreSheet onClose={() => setMore(false)}>
          {nav.filter((n) => !tabs.includes(n)).map(item)}
          <Button type="button" className="navlink" onClick={() => lock(auth.has_pin, reloadAuth)}><Icon name="lock" />{auth.has_pin ? 'Kunci sekarang' : 'Keluar'}</Button>
          </MoreSheet>
        </Suspense>
      )}
      {palette && <Suspense fallback={null}><Palette go={go} close={() => setPalette(false)} hasPin={auth.has_pin} reloadAuth={reloadAuth} /></Suspense>}
      <Toasts />
    </div>
  )
}
