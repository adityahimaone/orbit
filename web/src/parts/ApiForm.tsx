import { type FormEvent, useEffect, useState } from 'react'
import { act, toast } from '../actions'
import { api } from '../api'
import { t } from '../i18n'
import { type Api, readApi, readQueries, type SignInAt } from '../openapi'
import { MAX_OPERATIONS, type Operation, readsOnly } from '../operation'
import type { Connection } from '../types'
import { Button } from '../ui/button'
import { Check } from '../ui/checkbox'
import { SearchBox, SecretField, TextArea, TextField } from '../ui/form'
import { Modal } from '../ui/kit'
import { Picker } from '../ui/picker'

type Draft = { name: string; url: string; auth: Api['auth']; place: string }

const route = (o: Operation) => (o.query ? 'GraphQL' : `${o.method} ${o.path}`)

/** Makes tools from an API that does not speak MCP. Nothing is picked until the owner picks it. */
export default function ApiForm({ connection: c, vault, onClose }: { connection?: Connection; vault: boolean; onClose: (added?: string) => void }) {
  const [text, setText] = useState('')
  const [all, setAll] = useState<Operation[]>([])
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [filter, setFilter] = useState('')
  const [d, setD] = useState<Draft>({ name: c?.name ?? '', url: c?.url ?? '', auth: c?.auth ?? 'bearer', place: c?.place ?? '' })
  const [token, setToken] = useState('')
  const [at, setAt] = useState<SignInAt>({ authorize: '', token: '', scope: '' })
  const [needs, setNeeds] = useState<Api['scopes']>({})
  const [unknown, setUnknown] = useState(false)
  const id = c?.id
  useEffect(() => {
    let current = true
    if (id) {
      api<{ operations: Operation[]; sign_in: SignInAt | null }>(`/api/m/tools/connections/${id}/operations`).then(({ operations, sign_in }) => {
        if (!current) return
        setAll(operations)
        if (sign_in) setAt(sign_in)
        setPicked(new Set(operations.map((o) => o.name)))
      }, (e) => toast.error(e.message))
    }
    return () => { current = false }
  }, [id])

  const read = async () => {
    let from = '', source = text.trim()
    if (/^https:\/\/\S+$/.test(source)) {
      from = source
      if (!(await act(async () => { source = (await api<{ text: string }>('/api/m/tools/spec', 'POST', { url: from })).text }, t('api.fetched')))) return
    }
    const found = readApi(source, from)
    const operations = found?.operations ?? readQueries(source)
    setUnknown(!operations.length)
    if (!operations.length) return
    // Picked operations that the new text does not have stay, so that nothing disappears unasked.
    const names = new Set(operations.map((o) => o.name))
    setAll([...operations, ...all.filter((o) => picked.has(o.name) && !names.has(o.name))])
    if (found) setNeeds(found.scopes)
    if (found?.sign_in && !c) setAt(found.sign_in)
    if (found && !c) setD({ name: d.name || found.name, url: found.base, auth: found.auth, place: found.place })
  }
  const shown = all.filter((o) => `${o.name} ${o.method} ${o.path} ${o.description}`.toLowerCase().includes(filter.trim().toLowerCase()))
  const [kind, key] = d.place ? d.place.split(':') : ['', '']
  const toggle = (names: string[], on: boolean) => setPicked((old) => { const next = new Set(old); for (const n of names) if (on) next.add(n); else next.delete(n); return next })
  // Only what the picked operations need, as long as the owner did not write the scopes.
  const wanted = [...new Set([...picked].flatMap((n) => needs[n] ?? []))].join(' ')
  const scope = at.scope || wanted
  const oauth = d.auth === 'oauth'
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const input = { ...d, place: d.auth === 'bearer' ? d.place : '', token: d.auth === 'bearer' ? token : '', ...(oauth ? { sign_in: { ...at, scope } } : {}), expires_at: c?.expires_at ?? null, enabled: c?.enabled ?? true, operations: all.filter((o) => picked.has(o.name)) }
    let added = ''
    const ok = await act(async () => { added = (await api<{ id?: string }>(`/api/m/tools/connections${c ? `/${c.id}` : ''}`, c ? 'PUT' : 'POST', input)).id ?? '' }, c ? undefined : t(oauth ? 'api.signNext' : 'mcp.added', { name: d.name }))
    if (ok) onClose(oauth ? added : undefined)
  }
  return (
    <Modal title={c ? t('api.edit', { name: c.name }) : t('api.title')} onClose={() => onClose()} className="wideform">
      <form onSubmit={submit}>
        <TextArea label={t('api.source')} placeholder={t('api.sourceExample')} value={text} onChange={(v) => { setText(v); setUnknown(false) }} rows={3} autoFocus={!c} />
        <div className="row"><Button type="button" className={all.length ? 'btn small' : 'primary small'} disabled={!text.trim()} onClick={read}>{t('api.read')}</Button><span className="m" role="status">{t(unknown ? 'api.unknown' : 'api.note')}</span></div>
        {all.length > 0 && (
          <>
            <div className="toolbar bare"><SearchBox label={t('api.search')} placeholder={t('api.search')} value={filter} onChange={setFilter} /><span className="m">{t('api.picked', { count: picked.size, total: all.length })}</span></div>
            <div className="row"><Check label={t('tools.selectAll')} checked={shown.length > 0 && shown.every((o) => picked.has(o.name))} some={shown.some((o) => picked.has(o.name))} onChange={(on) => toggle(shown.map((o) => o.name), on)} />{t('tools.selectAll')}</div>
            <ul className="picks" aria-label={t('api.operations')}>
              {shown.map((o) => (
                <li key={o.name}><Check label={o.name} checked={picked.has(o.name)} onChange={(on) => toggle([o.name], on)} /><div><strong>{o.name}</strong> <span className="chip">{readsOnly(o) ? t('api.reads') : t('api.writes')}</span><p className="m"><code>{route(o)}</code> {o.description}</p></div></li>
              ))}
            </ul>
            <div className="formgrid">
              <TextField label={t('common.name')} value={d.name} onChange={(name) => setD({ ...d, name })} maxLength={60} required />
              <TextField label={t('api.base')} type="url" value={d.url} onChange={(url) => setD({ ...d, url })} maxLength={300} disabled={!!c && oauth} required />
              <Picker label={t('mcp.place')} value={d.auth === 'bearer' ? kind : d.auth} onChange={(k) => setD({ ...d, auth: k === 'none' || k === 'oauth' ? k : 'bearer', place: k === 'header' || k === 'query' ? `${k}:${key || 'X-API-Key'}` : '' })} options={c && oauth ? [['oauth', t('mcp.browser')]] : [['none', t('tools.noAuth')], ['', t('mcp.places.usual')], ['header', t('mcp.places.header')], ['query', t('mcp.places.query')], ...(c ? [] : [['oauth', t('mcp.browser')] as const])]} />
              {d.auth === 'bearer' && kind && <TextField label={t('mcp.placeName')} value={key} onChange={(k) => setD({ ...d, place: `${kind}:${k.trim()}` })} maxLength={64} required autoComplete="off" />}
              {oauth && (
                <>
                  <TextField label={t('api.authorize')} type="url" value={at.authorize} onChange={(authorize) => setAt({ ...at, authorize })} maxLength={500} required />
                  <TextField label={t('api.tokenUrl')} type="url" value={at.token} onChange={(x) => setAt({ ...at, token: x })} maxLength={500} required />
                  <div className="wide"><TextField label={t('api.scopes')} value={scope} onChange={(x) => setAt({ ...at, scope: x })} maxLength={2000} autoComplete="off" /></div>
                </>
              )}
              {d.auth === 'bearer' && <div className="wide"><SecretField label={c?.has_secret ? t('tools.newToken') : t('tools.token')} value={token} onChange={setToken} /></div>}
              <p className="m wide">{d.auth === 'none' ? t('mcp.openNote') : vault ? t(oauth ? 'api.signNote' : 'tools.tokenNote') : t('tools.noVault')} {t('mcp.personal')}</p>
            </div>
          </>
        )}
        <div className="row end">
          <Button type="button" className="btn" onClick={() => onClose()}>{t('common.cancel')}</Button>
          <Button type="submit" className="primary" disabled={!picked.size || picked.size > MAX_OPERATIONS || (d.auth !== 'none' && (!vault || (!oauth && !token && !c?.has_secret)))}>{t('common.save')}</Button>
        </div>
      </form>
    </Modal>
  )
}
