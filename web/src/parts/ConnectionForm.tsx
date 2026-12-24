import { useState, type FormEvent } from 'react'
import { act, send } from '../actions'
import { api } from '../api'
import { t } from '../i18n'
import type { Connection } from '../types'
import { Button } from '../ui/button'
import { DateField } from '../ui/date'
import { SecretField, TextField } from '../ui/form'
import { Confirm, Modal } from '../ui/kit'
import { Picker } from '../ui/picker'

const day = (at: number | null) => (at ? new Date(at * 1000).toISOString().slice(0, 10) : '')

/** Adds an MCP server, or edits one. A saved token is never sent back to the browser. */
export default function ConnectionForm({ connection: c, vault, onClose, onSignIn }: { connection: Connection | null; vault: boolean; onClose: () => void; onSignIn: (c: Connection) => void }) {
  const [name, setName] = useState(c?.name ?? '')
  const [url, setUrl] = useState(c?.url ?? 'https://')
  const [auth, setAuth] = useState<Connection['auth']>(c?.auth ?? (vault ? 'bearer' : 'none'))
  const [token, setToken] = useState('')
  const [expires, setExpires] = useState(day(c?.expires_at ?? null))
  const [enabled, setEnabled] = useState(c?.enabled ?? true)
  const [removing, setRemoving] = useState(false)
  const fixed = !!c?.machine || c?.auth === 'oauth'
  const base = '/api/m/tools/connections'
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const input = { name, url, auth, token: auth === 'bearer' ? token : '', expires_at: expires ? Date.parse(expires) / 1000 : null, enabled }
    if (c) {
      if (await send(`${base}/${c.id}`, 'PUT', input)) onClose()
      return
    }
    let id = ''
    if (!(await act(async () => { id = (await api<{ id: string }>(base, 'POST', input)).id }))) return
    if (auth === 'oauth') onSignIn({ id, name } as Connection)
    else onClose()
  }
  if (removing && c) return <Confirm title={t('tools.removeTitle', { name: c.name })} text={t('tools.removeText')} action={t('common.delete')} onClose={() => setRemoving(false)} onYes={async () => { if (await send(`${base}/${c.id}`, 'DELETE', undefined, t('tools.removed'))) onClose() }} />
  return (
    <Modal title={c ? t('tools.editTitle', { name: c.name }) : t('tools.addTitle')} onClose={onClose} className="wideform">
      <form onSubmit={submit}>
        <div className="formgrid">
          <TextField label={t('common.name')} value={name} onChange={setName} maxLength={60} required autoFocus />
          {!fixed && <Picker label={t('tools.auth')} value={auth} onChange={setAuth} options={[...(c ? [] : [['oauth', t('mcp.browser')] as const]), ['bearer', t('tools.bearer')], ['none', t('tools.noAuth')]]} />}
          {!fixed && <div className="wide"><TextField label={t('tools.url')} type="url" value={url} onChange={setUrl} maxLength={300} required /></div>}
          {auth === 'bearer' && (
            <>
              <SecretField label={c?.has_secret ? t('tools.newToken') : t('tools.token')} value={token} onChange={setToken} />
              <DateField label={t('tools.expires')} value={expires} onChange={setExpires} />
              <p className="m wide">{vault ? t('tools.tokenNote') : t('tools.noVault')}</p>
            </>
          )}
          {c && <Picker label={t('tools.use')} value={enabled ? 'on' : 'off'} onChange={(v) => setEnabled(v === 'on')} options={[['on', t('tools.on')], ['off', t('tools.off')]]} />}
        </div>
        <div className="row end">
          {c && <Button type="button" className="btn danger" onClick={() => setRemoving(true)}>{t('common.delete')}</Button>}
          <Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" className="primary" disabled={auth !== 'none' && !vault}>{t('common.save')}</Button>
        </div>
      </form>
    </Modal>
  )
}
