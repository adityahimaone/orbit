import { Switch, SwitchThumb } from '@ui-sdk/react/switch'
import { useState, type FormEvent } from 'react'
import { act, send, theme } from '../actions'
import { api, register } from '../api'
import type { PageProps } from '../App'
import { age, dateTime, moduleName } from '../format'
import { setLang, t, tx, useLang, type Lang } from '../i18n'
import { useLive } from '../live'
import { lock } from '../lock'
import type { Agent, AlertConfig, Integration, Module, Passkey, Session, Source } from '../types'
import { SecretField, TextField } from '../ui/form'
import { Icon } from '../ui/icons'
import { Card, Confirm, Load, Modal, PageHeader, Segmented, Status } from '../ui/kit'
import { Picker } from '../ui/picker'
import { Tip } from '../ui/tooltip'
import { Button } from '../ui/button'

type Tab = 'security' | 'modules' | 'sources' | 'alerts' | 'appearance'
const tabs: readonly Tab[] = ['security', 'modules', 'sources', 'alerts', 'appearance']

/** "Chrome on macOS" from a user agent string. */
function browser(ua: string) {
  const app = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : t('settings.browser')
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : ''
  return os ? t('settings.browserOn', { app, os }) : app
}

function Security({ hasPin, reloadAuth }: PageProps) {
  const keys = useLive<Passkey[]>('/api/account/passkeys')
  const sessions = useLive<Session[]>('/api/account/sessions')
  const [pin, setPin] = useState('')
  const [rename, setRename] = useState<Passkey | null>(null)
  const [label, setLabel] = useState('')
  const [remove, setRemove] = useState<Passkey | null>(null)
  const [revoke, setRevoke] = useState<Session | null>(null)

  const savePin = async (e: FormEvent) => {
    e.preventDefault()
    if (await send('/api/auth/pin', 'POST', { pin }, t('settings.pinSaved'))) { setPin(''); reloadAuth() }
  }
  const saveName = async (e: FormEvent) => {
    e.preventDefault()
    if (await send(`/api/account/passkeys/${rename!.id}`, 'PATCH', { label })) setRename(null)
  }

  return (
    <div className="cols">
      <Card title={t('settings.passkeys')} note={t('settings.passkeysNote')}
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
                      ? <Tip text={t('settings.lastPasskey')}><Button type="button" className="btn small" aria-disabled="true">{t('common.delete')}</Button></Tip>
                      : <Button type="button" className="btn small" onClick={() => setRemove(k)}>{t('common.delete')}</Button>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Load>
      </Card>

      <Card title={t('settings.sessions')} note={t('settings.sessionsNote')}>
        <Load q={sessions}>
          {(list) => (
            <ul className="list">
              {list.map((s) => (
                <li key={s.id}>
                  <div>
                    <strong>{browser(s.agent)}{s.current && <span className="chip">{t('settings.thisSession')}</span>}</strong>
                    <p className="m">{t('settings.signedIn', { date: dateTime(s.created_at) })} · {s.last_seen_at ? t('settings.active', { age: age(s.last_seen_at, Date.now()) }) : t('settings.lockedState')}</p>
                  </div>
                  {!s.current && <Button type="button" className="btn small" onClick={() => setRevoke(s)}>{t('settings.revoke')}</Button>}
                </li>
              ))}
            </ul>
          )}
        </Load>
      </Card>

      <Card title={hasPin ? t('settings.changePin') : t('settings.createPin')} note={t('settings.pinNote')}>
        <form className="pad" onSubmit={savePin}>
          <SecretField label={t('settings.newPin')} value={pin} onChange={setPin} fresh />
          <div className="row end">
            {hasPin && <Button type="button" className="btn" onClick={() => lock(true, reloadAuth)}><Icon name="lock" size={16} />{t('nav.lockNow')}</Button>}
            <Button type="submit" className="primary" disabled={pin.length < 6}>{t('settings.savePin')}</Button>
          </div>
        </form>
      </Card>

      <Card title={t('settings.current')}>
        <div className="pad">
          <p className="m">{t('settings.stepUp')}</p>
          <div className="row end"><Button type="button" className="btn" onClick={() => api('/api/auth/logout', 'POST').finally(reloadAuth)}><Icon name="out" size={16} />{t('nav.signOut')}</Button></div>
        </div>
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
      {revoke && <Confirm title={t('settings.revokeTitle')} text={t('settings.revokeText', { browser: browser(revoke.agent) })} action={t('settings.revoke')} onClose={() => setRevoke(null)} onYes={() => send(`/api/account/sessions/${revoke.id}`, 'DELETE', undefined, t('settings.sessionRevoked'))} />}
    </div>
  )
}

function Modules() {
  const q = useLive<Module[]>('/api/modules')
  return (
    <Card title={t('settings.modules')} note={t('settings.modulesNote')}>
      <Load q={q}>
        {(mods) => (
          <ul className="list">
            {mods.map((m) => (
              <li key={m.id}>
                <div><strong>{moduleName(m.id)}</strong><p className="m">{tx(`settings.about.${m.id}`, '')}</p></div>
                <Switch className="toggle" aria-label={t('settings.moduleSwitch', { name: moduleName(m.id) })} checked={m.enabled} onCheckedChange={(on) => { send(`/api/modules/${m.id}`, 'PUT', { enabled: on }, t('settings.moduleSaved')) }}><SwitchThumb /></Switch>
              </li>
            ))}
          </ul>
        )}
      </Load>
    </Card>
  )
}

function SourceList() {
  const sources = useLive<Source[]>('/api/sources')
  const setup = useLive<Integration[]>('/api/integrations')
  const now = Date.now()
  return (
    <div className="cols">
      <Card title={t('settings.dataSources')} note={t('settings.dataSourcesNote')}>
        <Load q={sources}>
          {(list) => (
            <ul className="list">
              {list.map((s) => (
                <li key={s.source}>
                  <div>
                    <Status s={!s.enabled ? 'off' : s.state === 'live' ? (s.error ? 'warn' : 'ok') : 'unknown'} label={s.source} />
                    <p className="m">{!s.enabled ? t('settings.moduleOff') : `${age(s.ok_at, now)}${s.state === 'stale' ? ` (${t('source.stale')})` : ''} · ${t('settings.every', { count: Math.round(s.interval_seconds / 60) })}`}</p>
                    {s.error && <p className="err">{s.error}</p>}
                  </div>
                  {s.push
                    ? <span className="chip">{t('settings.pushed')}</span>
                    : <Button type="button" className="btn small" disabled={!s.enabled} onClick={() => send(`/api/sources/${s.source}/refresh`, 'POST', undefined, t('settings.refetched', { source: s.source }))}><Icon name="sync" size={15} />{t('settings.refetch')}</Button>}
                </li>
              ))}
            </ul>
          )}
        </Load>
      </Card>
      <Card title={t('settings.integrations')} note={t('settings.integrationsNote')}>
        <Load q={setup}>
          {(list) => (
            <ul className="list">
              {list.map((i) => (
                <li key={i.id}>
                  <div>
                    <Status s={i.configured ? 'ok' : 'off'} label={t(i.configured ? 'settings.configured' : 'settings.notConfigured', { name: tx(`settings.integration.${i.id}.name`, i.name) })} />
                    <p className="m"><code>{tx(`settings.integration.${i.id}.env`, i.env)}</code></p>
                    <p className="m">{t('settings.permission', { scope: tx(`settings.integration.${i.id}.scope`, i.scope) })}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Load>
      </Card>
      <Agents />
    </div>
  )
}

function Agents() {
  const q = useLive<Agent[]>('/api/account/agents')
  const [revoke, setRevoke] = useState<Agent | null>(null)
  const now = Date.now()
  return (
    <Card title={t('settings.agents')} note={t('settings.agentsNote')}>
      <Load q={q}>
        {(list) => (
          <ul className="list">
            {!list.length && <li><p className="m">{t('settings.noAgents')}</p></li>}
            {list.map((a) => (
              <li key={a.id}>
                <div><strong>{a.label}</strong><p className="m">{t('settings.created', { date: dateTime(a.created_at) })} · {t('settings.sends', { scopes: a.scopes.replaceAll(',', ', ') })} · {a.used_at ? t('settings.lastPush', { age: age(a.used_at, now) }) : t('settings.neverUsed')}</p></div>
                <Button type="button" className="btn small" onClick={() => setRevoke(a)}>{t('settings.revokeAgent')}</Button>
              </li>
            ))}
          </ul>
        )}
      </Load>
      {revoke && <Confirm title={t('settings.revokeAgentTitle', { name: revoke.label })} text={t('settings.revokeAgentText')} action={t('settings.revokeAgentAction')} onClose={() => setRevoke(null)} onYes={() => send(`/api/account/agents/${revoke.id}`, 'DELETE', undefined, t('settings.agentRevoked'))} />}
    </Card>
  )
}

const HOURS = Array.from({ length: 24 }, (_, h) => [String(h), `${String(h).padStart(2, '0')}:00`] as const)

function Alerts() {
  const q = useLive<AlertConfig>('/api/alerts')
  return (
    <Card title={t('settings.telegram')} note={t('settings.telegramNote')}>
      <Load q={q}>
        {(c) => {
          const save = (change: Partial<AlertConfig>) => {
            const { enabled, quiet, quiet_from, quiet_to } = { ...c, ...change }
            void send('/api/alerts', 'PUT', { enabled, quiet, quiet_from, quiet_to })
          }
          // The same hour twice would mean no quiet hours at all; the switch does that.
          const hours = (other: number) => HOURS.filter(([h]) => Number(h) !== other)
          return (
            <ul className="list">
              <li>
                <div>
                  <Status s={!c.configured ? 'off' : c.error ? 'danger' : 'ok'} label={t(c.configured ? 'settings.configured' : 'settings.notConfigured', { name: 'Telegram' })} />
                  <p className="m">{!c.configured ? t('settings.telegramSetup') : c.sent_at ? t('settings.lastAlert', { age: age(c.sent_at, Date.now()) }) : t('settings.noAlertYet')}</p>
                  {c.error && <p className="err">{t('settings.alertError', { error: c.error })}</p>}
                </div>
                <Button type="button" className="btn small" disabled={!c.configured} onClick={() => send('/api/alerts/test', 'POST', undefined, t('settings.testSent'))}>{t('settings.sendTest')}</Button>
              </li>
              <li>
                <div><strong>{t('settings.alertsOn')}</strong><p className="m">{t('settings.alertsOnNote')}</p></div>
                <Switch className="toggle" aria-label={t('settings.alertsOn')} checked={c.enabled} onCheckedChange={(on) => save({ enabled: on })}><SwitchThumb /></Switch>
              </li>
              <li>
                <div><strong>{t('settings.quiet')}</strong><p className="m">{t('settings.quietNote')}</p></div>
                <Switch className="toggle" aria-label={t('settings.quiet')} checked={c.quiet} disabled={!c.enabled} onCheckedChange={(on) => save({ quiet: on })}><SwitchThumb /></Switch>
              </li>
              {c.enabled && c.quiet && (
                <li>
                  <div className="formgrid">
                    <Picker label={t('settings.quietFrom')} value={String(c.quiet_from)} options={hours(c.quiet_to)} onChange={(v) => save({ quiet_from: Number(v) })} />
                    <Picker label={t('settings.quietTo')} value={String(c.quiet_to)} options={hours(c.quiet_from)} onChange={(v) => save({ quiet_to: Number(v) })} />
                  </div>
                </li>
              )}
            </ul>
          )
        }}
      </Load>
    </Card>
  )
}

function Appearance() {
  const [mode, setMode] = useState<'sistem' | 'siang' | 'malam'>(() => (localStorage.getItem('orbit.theme') as 'siang' | 'malam') ?? 'sistem')
  const [density, setDensity] = useState<'lega' | 'padat'>(() => (localStorage.getItem('orbit.density') === 'padat' ? 'padat' : 'lega'))
  const language = useLang()
  const choose = async (next: Lang) => {
    // Saved on the account first so other browsers follow; the page redraws in the new language.
    await api('/api/prefs', 'PUT', { lang: next }).catch(() => {})
    await setLang(next)
  }
  return (
    <Card title={t('settings.appearance')} note={t('settings.appearanceNote')}>
      <dl>
        <dt>{t('settings.language')}</dt>
        <dd><Segmented label={t('settings.language')} value={language} onChange={choose} options={[['en', 'English'], ['id', 'Bahasa Indonesia']]} /></dd>
        <dt>{t('settings.theme')}</dt>
        <dd><Segmented label={t('settings.theme')} value={mode} onChange={(v) => { setMode(v); theme(v) }} options={[['sistem', t('settings.system')], ['siang', t('settings.light')], ['malam', t('settings.dark')]]} /></dd>
        <dt>{t('settings.density')}</dt>
        <dd><Segmented label={t('settings.density')} value={density} onChange={(v) => { setDensity(v); localStorage.setItem('orbit.density', v); document.documentElement.dataset.density = v }} options={[['lega', t('settings.comfortable')], ['padat', t('settings.compact')]]} /></dd>
      </dl>
    </Card>
  )
}

export default function Settings(props: PageProps) {
  const wanted = new URLSearchParams(props.url.split('?')[1]).get('tab') as Tab | null
  const tab = wanted && tabs.includes(wanted) ? wanted : 'security'
  return (
    <>
      <PageHeader title={t('settings.title')} lead={t('settings.lead')}>
        <Segmented label={t('settings.section')} value={tab} onChange={(v) => props.go(`/settings?tab=${v}`)} options={tabs.map((v) => [v, t(`settings.${v}`)] as const)} />
      </PageHeader>
      {tab === 'security' ? <Security {...props} /> : tab === 'modules' ? <Modules /> : tab === 'sources' ? <SourceList /> : tab === 'alerts' ? <Alerts /> : <Appearance />}
    </>
  )
}
