import { useState } from 'react'
import { act } from '../actions'
import { api } from '../api'
import { t } from '../i18n'
import { isRemote, linkEntry, type Pasted, read } from '../paste'
import type { NewApp, Tools } from '../types'
import { Button } from '../ui/button'
import { TextArea } from '../ui/form'
import { Modal } from '../ui/kit'
import { Copy } from './Copy'

/** One box for whatever a server's documentation gives: an address, a command or settings. */
export default function Paste({ data, onAdd, onClose }: { data: Tools; onAdd: (a: NewApp) => void; onClose: () => void }) {
  const [text, setText] = useState('')
  const [checking, setChecking] = useState('')
  const found = read(text)
  const add = async (p: Extract<Pasted, { place: string }>) => {
    const known = data.catalogue.find((a) => a.url === p.url)
    if (known && !p.token && known.access !== 'later') return onAdd(known)
    setChecking(p.url)
    let access: NewApp['access'] | undefined
    // A key that came along says how this server signs in.
    if (p.token || p.place) access = 'token'
    else await act(async () => { access = (await api<{ access: NewApp['access'] }>('/api/m/tools/detect', 'POST', { url: p.url })).access }, t('mcp.checked', { name: p.name }))
    setChecking('')
    if (access) onAdd({ id: '', name: p.name, url: p.url, access, token: p.token, place: p.place })
  }
  return (
    <Modal title={t('mcp.byAddress')} onClose={onClose} className="wideform">
      <TextArea label={t('mcp.paste')} placeholder={t('mcp.pasteExample')} value={text} onChange={setText} autoFocus />
      <p className="m">{t(text.trim() && !found.length ? 'mcp.pasteUnknown' : 'mcp.pasteNote')}</p>
      {found.map((p) => (isRemote(p) ? (
        <div className="pasted" key={p.name}>
          <div><strong>{p.name}</strong><p className="m"><code>{p.url}</code>{p.token ? ` · ${t('mcp.keyFound')}` : ''}</p></div>
          <Button type="button" className="primary small" disabled={!!checking || data.connections.length >= data.max_connections} aria-label={t('mcp.addTitle', { name: p.name })} onClick={() => add(p)}>{checking === p.url ? t('mcp.checking') : t('mcp.add')}</Button>
        </div>
      ) : (
        <div className="pasted local" key={p.name}>
          <Copy label={p.name} text={linkEntry(p)} />
          <p className="m">{t('mcp.pasteLocal')}{p.secrets.length ? ` ${t('mcp.pasteSecrets', { names: p.secrets.join(', ') })}` : ''}</p>
        </div>
      )))}
      <div className="row end"><Button type="button" className="btn" onClick={onClose}>{t('common.close')}</Button></div>
    </Modal>
  )
}
