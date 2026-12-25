import { useState } from 'react'
import { send } from '../actions'
import { dateTime } from '../format'
import { t } from '../i18n'
import { connectionStatus, signedOut } from '../mcp'
import type { Connection, Tools } from '../types'
import { Brand } from '../ui/brand'
import { Button } from '../ui/button'
import { Card, Confirm, Empty, Status } from '../ui/kit'

/** Every sign-in and token Orbit keeps, and Orbit's own registrations at other services. */
export default function Accounts({ data, onSignIn, onEdit }: { data: Tools; onSignIn: (c: Connection) => void; onEdit: (c: Connection) => void }) {
  const [leaving, setLeaving] = useState<Connection | null>(null)
  const [dropping, setDropping] = useState('')
  const accounts = data.connections.filter((c) => c.auth !== 'none')
  return (
    <>
      <Card quiet title={t('mcp.accounts')} note={t('mcp.accountsNote')}>
        {!accounts.length ? <Empty>{t('mcp.noAccounts')}</Empty> : (
          <ul className="list">
            {accounts.map((c) => {
              const status = connectionStatus(c, data.machines)
              return (
                <li key={c.id}>
                  <div className="appline"><Brand app={c.app} name={c.name} /><div>
                    <strong className="status">{c.name}<span className="m"><Status s={status.s} label={status.label} /></span></strong>
                    <p className="m">{t(c.auth === 'oauth' ? 'mcp.browser' : 'tools.bearer')} · {t('mcp.addedOn', { date: dateTime(c.created_at) })}{c.expires_at ? ` · ${t('tools.expiresOn', { date: dateTime(c.expires_at) })}` : ''}</p>
                  </div></div>
                  <div className="row">
                    {c.auth === 'oauth' && <Button type="button" className={signedOut(c) ? 'primary small' : 'btn small'} onClick={() => onSignIn(c)}>{t(signedOut(c) ? 'mcp.signIn' : 'mcp.signInAgain')}</Button>}
                    {c.auth === 'oauth' && c.has_secret && <Button type="button" className="btn small" onClick={() => setLeaving(c)}>{t('mcp.signOut')}</Button>}
                    <Button type="button" className="btn small" onClick={() => onEdit(c)}>{t('common.edit')}</Button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </Card>
      {data.clients.length > 0 && (
        <Card title={t('mcp.clients')} note={t('mcp.clientsNote')}>
          <ul className="list">
            {data.clients.map((c) => (
              <li key={c.issuer}>
                <div><strong>{new URL(c.issuer).hostname}</strong><p className="m">{t(c.source === 'auto' ? 'mcp.clientAuto' : 'mcp.clientManual')} · <code>{c.client_id}</code></p></div>
                <Button type="button" className="btn small danger" aria-label={`${t('common.delete')} ${new URL(c.issuer).hostname}`} onClick={() => setDropping(c.issuer)}>{t('common.delete')}</Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {leaving && <Confirm title={t('mcp.signOutTitle', { name: leaving.name })} text={t('mcp.signOutText')} action={t('mcp.signOut')} onClose={() => setLeaving(null)} onYes={() => void send(`/api/m/tools/connections/${leaving.id}/sign-out`, 'POST', undefined, t('mcp.signedOut'))} />}
      {dropping && <Confirm title={t('mcp.clientDelete', { name: new URL(dropping).hostname })} text={t('mcp.clientDeleteText')} action={t('common.delete')} onClose={() => setDropping('')} onYes={() => void send('/api/m/tools/clients', 'DELETE', { issuer: dropping })} />}
    </>
  )
}
