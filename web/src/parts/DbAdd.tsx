import { useState, type FormEvent } from 'react'
import { send } from '../actions'
import { t } from '../i18n'
import type { DbView } from '../types'
import { Button } from '../ui/button'
import { SecretField, TextArea, TextField } from '../ui/form'
import { Empty, Modal, Segmented } from '../ui/kit'

type Provider = 'd1' | 'turso' | 'other'

/** One dialog for every provider. A credential typed here is sent once and never shown again. */
export default function DbAdd({ d, onClose }: { d: DbView; onClose: () => void }) {
  const [provider, setProvider] = useState<Provider>('d1')
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [database, setDatabase] = useState('')
  const [account, setAccount] = useState('')
  const [token, setToken] = useState('')
  const [text, setText] = useState('')
  const ready = name && token && (provider === 'd1' ? database && (account || d.account) : url)
  const add = async (e: FormEvent) => {
    e.preventDefault()
    if (await send('/api/m/databases/custom', 'POST', { provider, name, token, ...(provider === 'd1' ? { database, account } : { url }) }, t('db.add.added'))) onClose()
  }
  const names = async (e: FormEvent) => {
    e.preventDefault()
    if (await send('/api/m/databases/names', 'POST', { text }, t('db.add.named'))) onClose()
  }
  return (
    <Modal title={t('db.add.title')} onClose={onClose}>
      <Segmented label={t('db.filter')} value={provider} onChange={setProvider} options={[['d1', t('db.add.d1')], ['turso', 'Turso'], ['other', t('db.add.other')]] as const} />
      {!d.vault ? <Empty>{t('db.add.vault')}</Empty> : (
        <form onSubmit={add}>
          <p className="m">{t(provider === 'd1' ? 'db.add.d1Note' : 'db.add.customNote')}</p>
          {provider !== 'd1' && d.statements.map((s) => <p key={s}><code>{s}</code></p>)}
          <TextField label={t('db.add.name')} value={name} onChange={setName} maxLength={64} required />
          {provider === 'd1' ? (
            <>
              <TextField label={t('db.add.databaseId')} value={database} onChange={setDatabase} required />
              <TextField label={t(d.account ? 'db.add.accountOptional' : 'db.add.account')} value={account} onChange={setAccount} />
            </>
          ) : <TextField label={t('db.add.url')} value={url} onChange={setUrl} required />}
          <SecretField label={t(provider === 'd1' ? 'db.add.apiToken' : 'db.add.token')} value={token} onChange={setToken} />
          <p className="m">{t(provider === 'd1' ? 'db.add.apiTokenNote' : 'db.add.tokenNote')}</p>
          <div className="row end"><Button type="submit" className="primary" disabled={!ready}>{t('db.add.test')}</Button></div>
        </form>
      )}
      {provider === 'd1' && (
        <form onSubmit={names}>
          <p className="m">{t('db.add.namesNote')}</p>
          <TextArea label={t('db.add.paste')} placeholder="" value={text} onChange={setText} rows={3} />
          <div className="row end"><Button type="submit" className="btn small" disabled={!text.trim()}>{t('db.add.save')}</Button></div>
        </form>
      )}
      <div className="row end"><Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button></div>
    </Modal>
  )
}
