import { useState } from 'react'
import { act } from '../actions'
import { api } from '../api'
import { t } from '../i18n'
import { useLive } from '../live'
import type { CatalogueApp } from '../types'
import { Brand } from '../ui/brand'
import { Button } from '../ui/button'
import { Card, Empty, Load } from '../ui/kit'

type Found = { more: boolean; servers: { id: string; name: string; about: string; url: string }[] }

/** What others published in the official MCP registry. Orbit checks how to sign in before it adds one. */
export default function RegistrySearch({ query, full, onAdd }: { query: string; full: boolean; onAdd: (a: CatalogueApp) => void }) {
  const q = useLive<Found>(`/api/m/tools/registry?q=${encodeURIComponent(query)}`)
  const [checking, setChecking] = useState('')
  const add = async (s: Found['servers'][number]) => {
    setChecking(s.url)
    let access: CatalogueApp['access'] | undefined
    await act(async () => { access = (await api<{ access: CatalogueApp['access'] }>('/api/m/tools/detect', 'POST', { url: s.url })).access }, t('mcp.checked', { name: s.name }))
    setChecking('')
    if (access) onAdd({ id: '', name: s.name, url: s.url, access })
  }
  return (
    <Card title={t('mcp.registry')} note={t('mcp.registryNote')}>
      <Load q={q} rows={3}>
        {(d) => (!d.servers.length ? <Empty>{t('mcp.noRegistry')}</Empty> : (
          <>
            <ul className="list">
              {d.servers.map((s) => (
                <li key={s.url}>
                  <div className="appline"><Brand app="" name={s.name} /><div><strong>{s.name}</strong><p className="m">{s.about}</p><p className="m"><code>{s.id}</code> · <code>{new URL(s.url).hostname}</code></p></div></div>
                  <Button type="button" className="btn small" disabled={full || !!checking} aria-label={t('mcp.addTitle', { name: s.name })} onClick={() => add(s)}>{checking === s.url ? t('mcp.checking') : t('mcp.add')}</Button>
                </li>
              ))}
            </ul>
            {d.more && <Empty>{t('mcp.moreRegistry')}</Empty>}
          </>
        ))}
      </Load>
    </Card>
  )
}
