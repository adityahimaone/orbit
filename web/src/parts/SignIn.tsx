import { type FormEvent, useRef, useState } from 'react'
import { act } from '../actions'
import { api, ApiError } from '../api'
import { t, tx } from '../i18n'
import type { Connection, NewApp, Tools } from '../types'
import { Button } from '../ui/button'
import { SecretField, TextField } from '../ui/form'
import { Modal } from '../ui/kit'
import { Picker } from '../ui/picker'
import { ExtLink } from '../ui/link'
import { Copy } from './Copy'

/** Adds an account of an app from the catalogue, or signs in to one that exists. */
export default function SignIn({ app, connection, data, onClose }: { app?: NewApp; connection?: Connection; data: Tools; onClose: () => void }) {
  const [label, setLabel] = useState('')
  const [token, setToken] = useState(app?.token ?? '')
  const [[kind, key], setPlace] = useState((app?.place || ':').split(':'))
  const [client, setClient] = useState({ id: '', secret: '' })
  const [need, setNeed] = useState('')
  // Kept over a failed attempt, so that trying again does not add the account twice.
  const made = useRef(connection?.id ?? '')
  const access = app?.access ?? 'oauth'
  const signs = access !== 'token' && access !== 'none'
  const name = app?.name ?? connection?.name ?? ''
  const blocked = access === 'document' && !data.document_ready
  const base = '/api/m/tools/connections'

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    let to = ''
    const ok = await act(async () => {
      if (!made.current) {
        const input = { name: `${name} ${label.trim()}`.trim(), url: app!.url, auth: signs ? 'oauth' : access === 'token' ? 'bearer' : 'none', token, place: kind && `${kind}:${key.trim()}`, expires_at: null, enabled: true }
        made.current = (await api<{ id: string }>(base, 'POST', input)).id
      }
      if (!signs) return
      try {
        to = (await api<{ url: string }>(`${base}/${made.current}/sign-in`, 'POST', need ? { client_id: client.id, client_secret: client.secret } : {})).url
      } catch (e) {
        if (e instanceof ApiError && (e.code === 'client_needed' || e.code === 'client_refused')) setNeed(e.code)
        throw e
      }
    }, signs ? t('mcp.opening', { name }) : t('mcp.added', { name }))
    if (!ok) return
    if (to) location.assign(to)
    else onClose()
  }

  return (
    <Modal title={t(connection ? 'mcp.signInTo' : 'mcp.addTitle', { name })} onClose={onClose} className="wideform">
      <form onSubmit={submit}>
        <div className="formgrid">
          {app && <p className="m wide">{tx(`mcp.about.${app.id || 'none'}`, app.url)}</p>}
          {!data.vault && access !== 'none' && <p className="note wide">{t('tools.noVault')}</p>}
          {blocked && <p className="note wide">{t('mcp.documentNote')}</p>}
          {!connection && <div className="wide"><TextField label={t('mcp.account')} placeholder={t('mcp.accountHint')} value={label} onChange={setLabel} maxLength={30} autoFocus /></div>}
          {access === 'token' && (
            <>
              <div className="wide"><SecretField label={t('tools.token')} value={token} onChange={setToken} /></div>
              {!app?.id && <Picker label={t('mcp.place')} value={kind} onChange={(k) => setPlace([k, k === 'header' && !key ? 'X-API-Key' : key])} options={[['', t('mcp.places.usual')], ['header', t('mcp.places.header')], ['query', t('mcp.places.query')]]} />}
              {kind && <TextField label={t('mcp.placeName')} value={key} onChange={(k) => setPlace([kind, k])} maxLength={64} required autoComplete="off" />}
              {kind === 'query' && <p className="note wide">{t('mcp.queryNote')}</p>}
            </>
          )}
          {need && (
            <>
              <div className="wide"><p>{t(need === 'client_refused' ? 'mcp.refusedNote' : 'mcp.clientNote', { name })}</p><Copy label={t('mcp.redirect')} text={data.callback} /></div>
              <TextField label={t('mcp.clientId')} value={client.id} onChange={(id) => setClient({ ...client, id })} maxLength={300} required autoComplete="off" />
              <SecretField label={t('mcp.clientSecret')} value={client.secret} onChange={(secret) => setClient({ ...client, secret })} />
            </>
          )}
          {app?.help && (need || access === 'token') && <p className="wide"><ExtLink href={app.help}>{t(access === 'token' ? 'mcp.makeToken' : 'mcp.makeClient')}</ExtLink></p>}
          <p className="m wide">{signs ? t('mcp.signNote', { name }) : access === 'token' ? t('tools.tokenNote') : t('mcp.openNote')} {t('mcp.personal')}</p>
        </div>
        <div className="row end">
          <Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" className="primary" disabled={blocked || (access !== 'none' && !data.vault) || (access === 'token' && !token)}>{signs ? t('mcp.continue', { name }) : t('mcp.addApp')}</Button>
        </div>
      </form>
    </Modal>
  )
}
