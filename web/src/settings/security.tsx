import { useState, type FormEvent } from 'react'
import { act, send } from '../actions'
import { api, register } from '../api'
import type { PageProps } from '../App'
import { age, dateTime } from '../format'
import { t } from '../i18n'
import { useLive } from '../live'
import { lock } from '../lock'
import type { Passkey, Session, Setting } from '../types'
import { Button } from '../ui/button'
import { SecretField, TextField } from '../ui/form'
import { Icon } from '../ui/icons'
import { Card, Confirm, Load, Modal } from '../ui/kit'
import { Tip } from '../ui/tooltip'
import { clock } from './words'

/** "Chrome on macOS" from a user agent string. */
function browser(ua: string) {
  const app = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : t('settings.browser')
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : ''
  return os ? t('settings.browserOn', { app, os }) : app
}

/** The chosen times as clock times of one day. The settings themselves follow below it. */
export function Lock({ hasPin }: PageProps) {
  const q = useLive<Setting[]>('/api/settings')
  const value = (name: string) => q.data?.find((s) => s.key === `security.lock.${name}`)?.value
  const idle = Number(value('idle')), away = value('away'), length = Number(value('length'))
  if (!q.data) return null
  const again = t(hasPin ? 'settings.byPin' : 'settings.byKey')
  const leaves = away !== 'off' && Number(away) < idle
  return (
    <Card quiet title={t('settings.when')}>
      <ul className="when">
        <li><span className="m">{t('settings.stop')}</span><strong>{clock(14, idle)}</strong><p className="m">{t('settings.stopNote')} {again}</p></li>
        <li><span className="m">{t('settings.leave')}</span><strong>{clock(14, leaves ? Number(away) : idle)}</strong><p className="m">{leaves ? `${t('settings.leaveNote')} ${again}` : t('settings.leaveOff')}</p></li>
        <li><span className="m">{t('settings.signed')}</span><strong>{clock(9, length)}</strong><p className="m">{t('settings.signedNote')}</p></li>
      </ul>
    </Card>
  )
}

export function Pin({ hasPin, reloadAuth }: PageProps) {
  const [pin, setPin] = useState('')
  const savePin = async (e: FormEvent) => {
    e.preventDefault()
    if (await send('/api/auth/pin', 'POST', { pin }, t('settings.pinSaved'))) { setPin(''); reloadAuth() }
  }
  return (
    <Card title={hasPin ? t('settings.changePin') : t('settings.createPin')} note={t('settings.pinNote')}>
      <form className="pad" onSubmit={savePin}>
        <SecretField label={t('settings.newPin')} value={pin} onChange={setPin} fresh />
        <div className="row end">
          {hasPin && <Button type="button" className="btn" onClick={() => lock(true, reloadAuth)}><Icon name="lock" size={16} />{t('nav.lockNow')}</Button>}
          <Button type="submit" className="primary" disabled={pin.length < 6}>{t('settings.savePin')}</Button>
        </div>
      </form>
    </Card>
  )
}

export function Passkeys() {
  const keys = useLive<Passkey[]>('/api/account/passkeys')
  const [rename, setRename] = useState<Passkey | null>(null)
  const [label, setLabel] = useState('')
  const [remove, setRemove] = useState<Passkey | null>(null)
  const saveName = async (e: FormEvent) => {
    e.preventDefault()
    if (await send(`/api/account/passkeys/${rename!.id}`, 'PATCH', { label })) setRename(null)
  }
  return (
    <>
      <Card title={t('settings.passkeys')} note={t('settings.stepUp')}
        actions={<Button type="button" className="primary" onClick={() => act(() => register(''), t('settings.passkeyAdded'))}><Icon name="plus" size={16} />{t('common.add')}</Button>}>
        <Load q={keys}>
          {(list) => (
            <ul className="list">
              {list.map((k) => (
                <li key={k.id}>
                  <div>
                    <strong className="status"><Icon name="key" size={16} />{k.label}</strong>
                    <p className="m">{t('settings.created', { date: dateTime(k.created_at) })} · {k.used_at ? t('settings.used', { date: dateTime(k.used_at) }) : t('settings.unused')}</p>
                  </div>
                  <div className="row">
                    <Button type="button" className="btn small" onClick={() => { setRename(k); setLabel(k.label) }}>{t('settings.rename')}</Button>
                    {list.length < 2
                      ? <Tip text={t('settings.lastPasskey')}><Button type="button" className="btn small danger" aria-disabled="true">{t('common.delete')}</Button></Tip>
                      : <Button type="button" className="btn small danger" onClick={() => setRemove(k)}>{t('common.delete')}</Button>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Load>
      </Card>
      {rename && (
        <Modal title={t('settings.renameTitle')} onClose={() => setRename(null)}>
          <form onSubmit={saveName}>
            <TextField label={t('common.name')} autoFocus maxLength={64} value={label} onChange={setLabel} />
            <div className="row end"><Button type="button" className="btn" onClick={() => setRename(null)}>{t('common.cancel')}</Button><Button type="submit" className="primary" disabled={!label.trim()}>{t('common.save')}</Button></div>
          </form>
        </Modal>
      )}
      {remove && <Confirm title={t('settings.removeKeyTitle', { name: remove.label })} text={t('settings.removeKeyText')} action={t('settings.removeKey')} onClose={() => setRemove(null)} onYes={() => send(`/api/account/passkeys/${remove.id}`, 'DELETE', undefined, t('settings.keyRemoved'))} />}
    </>
  )
}

export function Sessions({ reloadAuth }: PageProps) {
  const sessions = useLive<Session[]>('/api/account/sessions')
  const [revoke, setRevoke] = useState<Session | null>(null)
  return (
    <>
      <Card quiet title={t('settings.sessions')}>
        <Load q={sessions}>
          {(list) => (
            <ul className="list">
              {list.map((s) => (
                <li key={s.id}>
                  <div>
                    <strong>{browser(s.agent)}{s.current && <span className="chip">{t('settings.thisSession')}</span>}</strong>
                    <p className="m">{t('settings.signedIn', { date: dateTime(s.created_at) })} · {s.last_seen_at ? t('settings.active', { age: age(s.last_seen_at, Date.now()) }) : t('settings.lockedState')}</p>
                  </div>
                  {s.current
                    ? <Button type="button" className="btn small" onClick={() => api('/api/auth/logout', 'POST').finally(reloadAuth)}><Icon name="out" size={15} />{t('nav.signOut')}</Button>
                    : <Button type="button" className="btn small danger" onClick={() => setRevoke(s)}>{t('settings.revoke')}</Button>}
                </li>
              ))}
            </ul>
          )}
        </Load>
      </Card>
      {revoke && <Confirm title={t('settings.revokeTitle')} text={t('settings.revokeText', { browser: browser(revoke.agent) })} action={t('settings.revoke')} onClose={() => setRevoke(null)} onYes={() => send(`/api/account/sessions/${revoke.id}`, 'DELETE', undefined, t('settings.sessionRevoked'))} />}
    </>
  )
}
