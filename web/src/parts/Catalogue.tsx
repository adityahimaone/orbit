import { lazy, Suspense, useEffect, useState } from 'react'
import { t, tx } from '../i18n'
import type { CatalogueApp, Tools } from '../types'
import { Brand } from '../ui/brand'
import { Button } from '../ui/button'
import { SearchBox } from '../ui/form'
import { Card, Empty, Skeleton } from '../ui/kit'

const RegistrySearch = lazy(() => import('./RegistrySearch'))

export default function Catalogue({ data, full, onAdd, onOpen, onCustom, onApi }: { data: Tools; full: boolean; onAdd: (a: CatalogueApp) => void; onOpen: (id: string) => void; onCustom: () => void; onApi: () => void }) {
  const [text, setText] = useState('')
  // The registry is asked when typing pauses, not for every letter.
  const [query, setQuery] = useState('')
  useEffect(() => {
    const later = setTimeout(() => setQuery(text.trim().slice(0, 60)), 500)
    return () => clearTimeout(later)
  }, [text])
  const about = (a: CatalogueApp) => tx(`mcp.about.${a.id}`, a.url)
  const shown = data.catalogue.filter((a) => `${a.name} ${about(a)}`.toLowerCase().includes(text.trim().toLowerCase()))
  return (
    <>
    <Card quiet title={t('mcp.catalogue')} note={t('mcp.catalogueNote')} actions={<div className="row"><Button type="button" className="btn small" disabled={full} onClick={onCustom}>{t('mcp.byAddress')}</Button><Button type="button" className="btn small" disabled={full} onClick={onApi}>{t('api.title')}</Button></div>}>
      <div className="toolbar"><SearchBox label={t('mcp.searchCatalogue')} placeholder={t('mcp.searchCatalogue')} value={text} onChange={setText} /><span className="m">{t('mcp.apps', { count: shown.length })}</span></div>
      {!shown.length ? <Empty>{t('mcp.noApp')}</Empty> : (
        <ul className="list">
          {shown.map((a) => {
            const has = data.connections.some((c) => c.app === a.id)
            return (
              <li key={a.id}>
                <div className="appline"><Brand app={a.id} name={a.name} /><div><strong>{a.name}</strong><p className="m">{about(a)}</p></div></div>
                {a.access === 'later' ? <span className="m">{t('mcp.notYet')}</span> : (
                  <div className="row">
                    {has && <Button type="button" className="btn small" aria-label={t('mcp.openApp', { name: a.name })} onClick={() => onOpen(a.id)}>{t('mcp.open')}</Button>}
                    <Button type="button" className="btn small" disabled={full} aria-label={has ? t('mcp.addAccountTo', { name: a.name }) : t('mcp.addTitle', { name: a.name })} onClick={() => onAdd(a)}>{has ? t('mcp.addAccount') : t('mcp.add')}</Button>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </Card>
    {query.length > 1 && <Suspense fallback={<Skeleton rows={3} />}><RegistrySearch key={query} query={query} full={full} onAdd={onAdd} /></Suspense>}
    </>
  )
}
