// The only place anchors are written.
import type { ComponentProps, MouseEvent, ReactNode } from 'react'

type Anchor = Omit<ComponentProps<'a'>, 'href' | 'title'>

/** In-app navigation: a real link (open in new tab works) that does not reload the page. */
export function NavLink({ to, go, current, onClick, ...rest }: Anchor & { to: string; go: (to: string) => void; current?: boolean }) {
  return (
    <a
      {...rest}
      href={to}
      aria-current={current ? 'page' : undefined}
      onClick={(e: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(e)
        if (e.metaKey || e.ctrlKey || e.shiftKey) return
        e.preventDefault()
        go(to)
      }}
    />
  )
}

export const ExtLink = ({ href, className, children }: { href: string; className?: string; children: ReactNode }) => (
  <a className={className} href={href} target="_blank" rel="noreferrer">{children}</a>
)

export const SkipLink = ({ to, children }: { to: string; children: ReactNode }) => <a className="skip" href={`#${to}`}>{children}</a>
