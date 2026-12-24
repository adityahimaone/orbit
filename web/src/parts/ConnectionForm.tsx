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
import { VaultField } from './VaultLink'

const day = (at: number | null) => (at ? new Date(at * 1000).toISOString().slice(0, 10) : '')

/** Edits a server. A saved token is never sent back to the browser. */
export default function ConnectionForm({ connection: c, vault, onClose }: { connection: Connection; vault: boolean; onClose: () => void }) {
  const [name, setName] = useState(c.name)
  const [url, setUrl] = useState(c.url)
  const [auth, setAuth] = useState(c.auth)
  const [token, setToken] = useState('')
  const [expires, setExpires] = useState(day(c.expires_at))
  const [enabled, setEnabled] = useState(c.enabled)
  const [link, setLink] = useState(c.vault_url)
  const [outside, setOutside] = useState(c.outside)
  const [removing, setRemoving] = useState(false)
  const fixed = !!c.machine || c.app === 'orbit' || c.auth === 'oauth'
  const path = `/api/m/tools/connections/${c.id}`
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (await act(async () => {
      if (link !== c.vault_url) await api(`${path}/vault`, 'PUT', { url: link })
      if (outside !== c.outside) await api(`${path}/outside`, 'PUT', { outside })
      await api(path, 'PUT', { name, url, auth, token: auth === 'bearer' ? token : '', place: c.place, expires_at: expires ? Date.parse(expires) / 1000 : null, enabled })
    })) onClose()
  }
  if (removing) return <Confirm title={t('tools.removeTitle', { name: c.name })} text={t('tools.removeText')} action={t('common.delete')} onClose={() => setRemoving(false)} onYes={async () => { if (await send(path, 'DELETE', undefined, t('tools.removed'))) onClose() }} />
  return (
    <Modal title={t('tools.editTitle', { name: c.name })} onClose={onClose} className="wideform">
      <form onSubmit={submit}>
        <div className="formgrid">
          <TextField label={t('common.name')} value={name} onChange={setName} maxLength={60} required autoFocus />
          {!fixed && <Picker label={t('tools.auth')} value={auth} onChange={setAuth} options={[['bearer', t('tools.bearer')], ['none', t('tools.noAuth')]]} />}
          {!fixed && <div className="wide"><TextField label={t('tools.url')} type="url" value={url} onChange={setUrl} maxLength={300} required /></div>}
          {auth === 'bearer' && (
            <>
              <SecretField label={c.has_secret ? t('tools.newToken') : t('tools.token')} value={token} onChange={setToken} />
              <DateField label={t('tools.expires')} value={expires} onChange={setExpires} />
              <p className="m wide">{vault ? t('tools.tokenNote') : t('tools.noVault')}</p>
            </>
          )}
          <Picker label={t('tools.use')} value={enabled ? 'on' : 'off'} onChange={(v) => setEnabled(v === 'on')} options={[['on', t('tools.on')], ['off', t('tools.off')]]} />
          {c.app !== 'orbit' && <Picker label={t('tools.writers')} value={outside ? 'others' : 'me'} onChange={(v) => setOutside(v === 'others')} options={[['others', t('tools.others')], ['me', t('tools.onlyMe')]]} />}
          {auth !== 'none' && <VaultField value={link} onChange={setLink} />}
        </div>
        <div className="row end">
          <Button type="button" className="btn danger" onClick={() => setRemoving(true)}>{t('common.delete')}</Button>
          <Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" className="primary" disabled={auth !== 'none' && !vault}>{t('common.save')}</Button>
        </div>
      </form>
    </Modal>
  )
}
