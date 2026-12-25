import { Suspense, useEffect, useRef, useState } from 'react'
import type { PageProps } from '../App'
import { Boundary } from '../Boundary'
import { t } from '../i18n'
import { useLive } from '../live'
import { Fields } from '../settings/Fields'
import { find, groups, pages, place } from '../settings/menu'
import { label, note } from '../settings/words'
import type { Setting } from '../types'
import { SearchBox } from '../ui/form'
import { Icon } from '../ui/icons'
import { Card, Empty, PageHeader, Skeleton } from '../ui/kit'
import { NavLink } from '../ui/link'

/** Pages and single settings whose words contain everything that was typed. */
function Results({ query, go }: { query: string; go: (to: string) => void }) {
  const q = useLive<Setting[]>('/api/settings')
  const where = (key: string) => pages.find((p) => [p.id, ...(p.also ?? [])].some((id) => key.startsWith(`${p.group}.${id}.`)))
  const all = [
    ...pages.map((p) => ({ to: p.to, name: t(p.label), about: t(p.lead), path: t(`nav.set.${p.group}`) })),
    ...(q.data ?? []).map((s) => { const p = where(s.key); return { to: place(s.key), name: label(s.key), about: note(s.key), path: p ? `${t(`nav.set.${p.group}`)} / ${t(p.label)}` : '' } }),
  ]
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const hits = all.filter((r) => words.every((w) => `${r.name} ${r.about} ${r.path}`.toLowerCase().includes(w)))
  return (
    <Card quiet title={t('settings.found')}>
      {hits.length
        ? <ul className="list results">{hits.map((r) => <li key={r.to}><NavLink to={r.to} go={go}><strong>{r.name}</strong><span className="m">{r.path}</span></NavLink></li>)}</ul>
        : <Empty>{t('settings.nothing')}</Empty>}
    </Card>
  )
}

export default function Settings(props: PageProps) {
  const { page, at, hit } = find(props.url)
  const [query, setQuery] = useState('')
  const panel = useRef<HTMLDivElement>(null)
  const first = useRef(true)

  // On a phone the pressed link disappears with the menu, so focus goes to what replaced it.
  useEffect(() => {
    if (!first.current && at && matchMedia('(max-width:800px)').matches) panel.current?.focus({ preventScroll: true })
    first.current = false
  }, [at])

  const go = (to: string) => { setQuery(''); props.go(to) }
  const Panel = page.panel
  return (
    <>
      <PageHeader title={t('nav.settings')}>
        <SearchBox label={t('settings.find')} placeholder={t('settings.find')} value={query} onChange={setQuery} />
      </PageHeader>
      {query.trim() ? <Results query={query} go={go} /> : (
        <div className="settings" data-list={!at || undefined}>
          <nav className="submenu" aria-label={t('nav.settings')}>
            {(Object.keys(groups) as (keyof typeof groups)[]).map((g) => (
              <section key={g} aria-labelledby={`set-${g}`}>
                <h2 id={`set-${g}`}>{t(`nav.set.${g}`)}</h2>
                <ul>{pages.filter((p) => p.group === g).map((p) => <li key={p.id}><NavLink to={p.to} go={go} current={p === page}><span>{t(p.label)}</span><Icon name="right" size={14} /></NavLink></li>)}</ul>
              </section>
            ))}
          </nav>
          <div className="settingspage" ref={panel} tabIndex={-1}>
            <header>
              <NavLink className="narrow-only back" to="/settings" go={go}><Icon name="left" size={14} />{t('nav.settings')}</NavLink>
              <h2>{t(page.label)}</h2><p className="m">{t(page.lead)}</p>
            </header>
            <Boundary key={page.to}>
              <Suspense fallback={<Skeleton rows={4} />}>{Panel && <Panel {...props} go={go} />}</Suspense>
              {[page.id, ...(page.also ?? [])].map((id) => <Fields key={id} page={`${page.group}.${id}`} hit={hit} />)}
            </Boundary>
          </div>
        </div>
      )}
    </>
  )
}
