import type { MouseEvent, ReactNode } from 'react'

export const Logo = () => (
  <span className="logo">
    <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
      <circle cx="11" cy="13" r="9" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M11 4a9 9 0 0 0 0 18c-3-2-4.500-5.500-4.500-9S8 6 11 4z" fill="currentColor" />
      <rect x="19" y="2" width="4" height="4" fill="currentColor" />
    </svg>
    Orbit
  </span>
)

const links = [['/', 'Hub'], ['/perangkat', 'Perangkat'], ['/cloudflare', 'Cloudflare'], ['/github', 'GitHub'], ['/renewal', 'Renewal'], ['/pengaturan', 'Pengaturan']] as const

export function Shell({ path, go, demo, children }: { path: string; go: (p: string) => void; demo: boolean; children: ReactNode }) {
  const click = (to: string) => (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey) return
    e.preventDefault()
    go(to)
  }
  return (
    <div className="shell">
      <nav aria-label="Menu utama">
        <Logo />
        {links.map(([to, label]) => (
          <a key={to} href={to} onClick={click(to)} aria-current={path === to ? 'page' : undefined}>{label}</a>
        ))}
        {demo && <span className="m demo">Data contoh</span>}
      </nav>
      <main>{children}</main>
    </div>
  )
}
