import { Suspense, useEffect, useRef, useState } from 'react'
import type { PageProps } from '../App'
import { t } from '../i18n'
import { useLive } from '../live'
import { Fields } from '../settings/Fields'
import { find, pages, place } from '../settings/menu'
import { label, note } from '../settings/words'
import type { Setting } from '../types'
import { SearchBox } from '../ui/form'
import { Icon } from '../ui/icons'
import { Card, Empty, PageHeader, Skeleton } from '../ui/kit'
import { NavLink } from '../ui/link'

/** Pages and single settings whose words contain everything that was typed. */
function Results({ query, go }: { query: string; go: (to: string) => void }) {
  const q = useLive<Setting[]>('/api/settings')
  const where = (key: string) => pages.find((p) => key.startsWith(`${p.group}.${p.id}.`))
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
  const { group, list, page, at, hit } = find(props.url)
  const [query, setQuery] = useState('')
  const panel = useRef<HTMLDivElement>(null)
  const first = useRef(true)
  const name = t(`nav.set.${group}`)
  const many = list.length > 1

  // On a phone the pressed link disappears with the list, so focus goes to what replaced it.
  useEffect(() => {
    if (!first.current && at && matchMedia('(max-width:800px)').matches) panel.current?.focus({ preventScroll: true })
    first.current = false
  }, [at])

  const go = (to: string) => { setQuery(''); props.go(to) }
  const Panel = page.panel
  return (
    <>
      <PageHeader title={name} lead={many ? undefined : t(page.lead)}>
        <SearchBox label={t('settings.find')} placeholder={t('settings.find')} value={query} onChange={setQuery} />
      </PageHeader>
      {query.trim() ? <Results query={query} go={go} /> : (
        <div className={many ? 'settings' : undefined} data-list={(many && !at) || undefined}>
          {many && (
            <nav className="submenu" aria-label={name}>
              <ul>{list.map((p) => <li key={p.id}><NavLink to={`/settings/${group}/${p.id}`} go={go} current={p === page}><span>{t(p.label)}</span><Icon name="right" size={14} /></NavLink></li>)}</ul>
            </nav>
          )}
          <div className="settingspage" ref={panel} tabIndex={-1}>
            {many && (
              <header>
                <NavLink className="narrow-only back" to={`/settings/${group}`} go={go}><Icon name="left" size={14} />{name}</NavLink>
                <h2>{t(page.label)}</h2><p className="m">{t(page.lead)}</p>
              </header>
            )}
            <Suspense fallback={<Skeleton rows={4} />}>{Panel && <Panel key={page.id} {...props} go={go} />}</Suspense>
            <Fields key={`${group}.${page.id}`} page={`${group}.${page.id}`} hit={hit} />
          </div>
        </div>
      )}
    </>
  )
}
