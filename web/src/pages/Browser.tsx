import { useState, type FormEvent } from 'react'
import { act, send } from '../actions'
import { api, reason } from '../api'
import type { PageProps } from '../App'
import { age } from '../format'
import { t, tx } from '../i18n'
import { useLive } from '../live'
import type { Browser as Data, BrowserConnection, BrowserProfile, BrowserWatch } from '../types'
import { Button } from '../ui/button'
import { TagField, TextField } from '../ui/form'
import { Card, Confirm, Empty, Load, Modal, PageHeader, Sources } from '../ui/kit'
import { ExtLink, NavLink } from '../ui/link'
import { Picker } from '../ui/picker'

const LEVELS = ['signed-in', 'sandbox', 'watch'] as const
const at = (c: BrowserConnection) => `/api/m/browser/connections/${c.id}`
const since = (seconds: number) => age(seconds, Date.now())
const BLANK: BrowserProfile = { id: '', name: '', level: 'signed-in', route: 'direct', domains: [], accounts: [], timezone: '', locale: '', extension: false }

function Edit({ c, from, onClose }: { c: BrowserConnection; from: BrowserProfile | null; onClose: () => void }) {
  const [p, setP] = useState<BrowserProfile>(from ?? BLANK)
  const [busy, setBusy] = useState(false)
  const set = (v: Partial<BrowserProfile>) => setP({ ...p, ...v })
  const account = (i: number, v: Partial<BrowserProfile['accounts'][number]>) => set({ accounts: p.accounts.map((a, n) => (n === i ? { ...a, ...v } : a)) })
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    const ok = await send(`${at(c)}/profiles`, 'PUT', { profile: p }, t('browser.saved'))
    setBusy(false)
    if (ok) onClose()
  }
  const taken = !from && c.profiles.some((x) => x.id === p.id)
  return (
    <Modal title={from ? from.name : t('browser.add')} onClose={onClose}>
      <form onSubmit={submit}>
        <TextField label={t('browser.name')} value={p.name} onChange={(name) => set({ name })} maxLength={80} autoFocus />
        {!from && <TextField label={t('browser.id')} hint={t('browser.idHint')} value={p.id} onChange={(id) => set({ id: id.toLowerCase() })} maxLength={40} autoComplete="off" spellCheck={false} />}
        <Picker label={t('browser.level')} value={p.level} options={LEVELS.map((l) => [l, t(`browser.levelName.${l}`)] as const)} onChange={(level) => set({ level })} />
        <p className="m">{t(`browser.levelNote.${p.level}`)}</p>
        <Picker label={t('browser.route')} value={p.route} options={c.routes.map((r) => [r, r === 'direct' ? t('browser.routeDirect') : r] as const)} onChange={(route) => set({ route })} />
        {p.level !== 'sandbox' && <TagField label={t('browser.domains')} placeholder={t('browser.domainsHint')} value={p.domains} onChange={(domains) => set({ domains })} max={50} longest={253} />}
        {p.level === 'signed-in' && (
          <div className="accounts" role="group" aria-label={t('browser.accounts')}>
            <p>{t('browser.accounts')}</p>
            {!c.accounts && <p className="m">{t('browser.accountsOff')}</p>}
            {p.accounts.map((a, i) => (
              <div className="row wrap" key={i}>
                <TextField label={t('browser.accountId')} value={a.id} onChange={(id) => account(i, { id: id.toLowerCase() })} maxLength={40} autoComplete="off" spellCheck={false} />
                <TextField label={t('browser.accountLabel')} value={a.label} onChange={(label) => account(i, { label })} maxLength={80} />
                <TextField label={t('browser.accountItem')} value={a.item} onChange={(item) => account(i, { item: item.trim() })} maxLength={100} autoComplete="off" spellCheck={false} />
                <Button type="button" className="btn small" onClick={() => set({ accounts: p.accounts.filter((_, n) => n !== i) })}>{t('browser.removeAccount')}</Button>
              </div>
            ))}
            <Button type="button" className="btn small" onClick={() => set({ accounts: [...p.accounts, { id: '', label: '', item: '' }] })}>{t('browser.addAccount')}</Button>
          </div>
        )}
        <div className="row end">
          <Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" className="primary" disabled={busy || !p.id || !p.name.trim() || taken || (p.level === 'signed-in' && !p.domains.length)}>{t('common.save')}</Button>
        </div>
      </form>
    </Modal>
  )
}

/** The address of the live view is asked for on demand and opened by a click, so no browser blocks the tab. */
function Watch({ c, session, onClose }: { c: BrowserConnection; session: string; onClose: () => void }) {
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const ask = async () => {
    setBusy(true)
    let got = ''
    await act(async () => { got = (await api<{ url: string }>(`${at(c)}/sessions/${session}/live`, 'POST')).url }, t('browser.ready'))
    setUrl(got)
    setBusy(false)
  }
  return (
    <Modal title={t('browser.watchTitle')} onClose={onClose}>
      <p className="m">{t('browser.watchLead')}</p>
      <div className="row end">
        <Button type="button" className="btn" onClick={onClose}>{t('common.close')}</Button>
        {url ? <ExtLink className="aslink btn primary" href={url}>{t('browser.openLive')}</ExtLink> : <Button type="button" className="primary" disabled={busy} onClick={() => { void ask() }}>{t('browser.watch')}</Button>}
      </div>
    </Modal>
  )
}

function Resume({ c, session, onClose }: { c: BrowserConnection; session: string; onClose: () => void }) {
  const [note, setNote] = useState('')
  return (
    <Modal title={t('browser.resumeTitle')} onClose={onClose}>
      <form onSubmit={async (e) => { e.preventDefault(); if (await send(`${at(c)}/sessions/${session}/resume`, 'POST', { note }, t('browser.resumed'))) onClose() }}>
        <TextField label={t('browser.note')} value={note} onChange={setNote} maxLength={300} autoFocus />
        <div className="row end">
          <Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" className="primary">{t('browser.resume')}</Button>
        </div>
      </form>
    </Modal>
  )
}

const EVERY = ['15', '60', '360', '1440'] as const

function EditWatch({ c, from, onClose }: { c: BrowserConnection; from: BrowserWatch | null; onClose: () => void }) {
  const [w, setW] = useState({ id: from?.id ?? '', profile: from?.profile ?? c.profiles[0]?.id ?? '', url: from?.url ?? '', every: String(from?.every ?? 60), contains: from?.contains ?? '' })
  const [busy, setBusy] = useState(false)
  const set = (v: Partial<typeof w>) => setW({ ...w, ...v })
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    const ok = await send(`${at(c)}/watches`, 'PUT', { watch: { ...w, every: Number(w.every) } }, t('browser.watchSaved'))
    setBusy(false)
    if (ok) onClose()
  }
  const taken = !from && !!c.watches?.some((x) => x.id === w.id)
  return (
    <Modal title={from ? from.id : t('browser.addWatch')} onClose={onClose}>
      <form onSubmit={submit}>
        {!from && <TextField label={t('browser.id')} hint={t('browser.idHint')} value={w.id} onChange={(id) => set({ id: id.toLowerCase() })} maxLength={40} autoComplete="off" spellCheck={false} autoFocus />}
        <TextField label={t('browser.url')} value={w.url} onChange={(url) => set({ url: url.trim() })} maxLength={600} autoComplete="off" spellCheck={false} />
        <Picker label={t('browser.profile')} value={w.profile} options={c.profiles.map((p) => [p.id, p.name] as const)} onChange={(profile) => set({ profile })} />
        <Picker label={t('browser.every')} value={w.every} options={[...new Set([...EVERY, w.every])].map((m) => [m, tx(`browser.everyName.${m}`, t('browser.minutes', { n: m }))] as const)} onChange={(every) => set({ every })} />
        <TextField label={t('browser.contains')} hint={t('browser.containsHint')} value={w.contains} onChange={(contains) => set({ contains })} maxLength={100} />
        <div className="row end">
          <Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" className="primary" disabled={busy || !w.id || !w.profile || !/^https?:\/\/\S+$/.test(w.url) || taken}>{t('common.save')}</Button>
        </div>
      </form>
    </Modal>
  )
}

/** Watched pages and recorded flows. Both live on the computer, next to the profiles they use. */
function Repeats({ c, usable, name }: { c: BrowserConnection; usable: boolean; name: (id: string) => string }) {
  const [open, setOpen] = useState<{ kind: 'watch'; watch: BrowserWatch | null } | { kind: 'watchRemove' | 'flowRemove'; id: string } | null>(null)
  // One request at a time: reading a page or running a flow takes a while.
  const [busy, setBusy] = useState('')
  const run = async (key: string, path: string, done: string) => {
    setBusy(key)
    await send(path, 'POST', undefined, done)
    setBusy('')
  }
  const close = () => setOpen(null)
  return (
    <>
      <Card title={t('browser.watches')} actions={usable && c.can.watches && !!c.profiles.length && <Button type="button" className="primary" onClick={() => setOpen({ kind: 'watch', watch: null })}>{t('browser.addWatch')}</Button>}>
        {!c.watches?.length ? <Empty>{t('browser.noWatches')}</Empty> : (
          <ul className="list">
            {c.watches.map((w) => (
              <li key={w.id}>
                <div>
                  {w.id}
                  <p className="m">{[w.url, name(w.profile), w.checked ? t('browser.read', { age: since(w.checked) }) : t('browser.neverRead')].join(' · ')}</p>
                  {w.error && <p className="m">{w.error}</p>}
                  {w.unseen && (
                    <>
                      <p>{t('browser.changed', { age: since(w.changed) })}</p>
                      {w.added.map((l, i) => <p className="m" key={`a${i}`}>{t('browser.added', { line: l })}</p>)}
                      {w.removed.map((l, i) => <p className="m" key={`r${i}`}>{t('browser.gone', { line: l })}</p>)}
                    </>
                  )}
                </div>
                {usable && (
                  <div className="row wrap">
                    {w.unseen && c.can.watches && <Button type="button" className="primary small" onClick={() => { void send(`${at(c)}/watches/${w.id}/seen`, 'POST', undefined, t('browser.seen')) }}>{t('browser.markSeen')}</Button>}
                    {c.can.check && <Button type="button" className="btn small" disabled={!!busy} onClick={() => { void run(w.id, `${at(c)}/watches/${w.id}/check`, t('browser.checked')) }}>{busy === w.id ? t('browser.checking') : t('browser.check')}</Button>}
                    {c.can.watches && <Button type="button" className="btn small" onClick={() => setOpen({ kind: 'watch', watch: w })}>{t('browser.edit')}</Button>}
                    {c.can.watches && <Button type="button" className="danger small" onClick={() => setOpen({ kind: 'watchRemove', id: w.id })}>{t('browser.remove')}</Button>}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title={t('browser.flows')}>
        {!c.flows?.length ? <Empty>{t('browser.noFlows')}</Empty> : (
          <ul className="list">
            {c.flows.map((f) => (
              <li key={f.id}>
                <div>{f.name}<p className="m">{name(f.profile)} · {t('browser.steps', { n: f.steps.length })}</p>{f.steps.map((s, i) => <p className="m" key={i}><code>{s}</code></p>)}</div>
                {usable && (
                  <div className="row wrap">
                    {c.can.run && <Button type="button" className="btn small" disabled={!!busy} onClick={() => { void run(f.id, `${at(c)}/flows/${f.id}/run`, t('browser.ran')) }}>{busy === f.id ? t('browser.runningFlow') : t('browser.run')}</Button>}
                    {c.can.forget && <Button type="button" className="danger small" onClick={() => setOpen({ kind: 'flowRemove', id: f.id })}>{t('browser.remove')}</Button>}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      {open?.kind === 'watch' && <EditWatch c={c} from={open.watch} onClose={close} />}
      {(open?.kind === 'watchRemove' || open?.kind === 'flowRemove') && (
        <Confirm title={t('browser.removeTitle', { name: open.id })} text={t(open.kind === 'flowRemove' ? 'browser.removeFlowText' : 'browser.removeWatchText')} action={t('browser.remove')} onClose={close}
          onYes={() => { void send(`${at(c)}/${open.kind === 'flowRemove' ? 'flows' : 'watches'}/${open.id}`, 'DELETE', undefined, t('browser.deleted')) }} />
      )}
    </>
  )
}

type Open = { kind: 'edit'; profile: BrowserProfile | null } | { kind: 'remove'; profile: BrowserProfile } | { kind: 'watch' | 'resume'; session: string } | null

function Computer({ c, hub }: { c: BrowserConnection; hub: boolean }) {
  const [open, setOpen] = useState<Open>(null)
  const usable = hub && c.enabled
  const close = () => setOpen(null)
  const name = (id: string) => c.profiles.find((p) => p.id === id)?.name ?? id
  const note = !c.enabled ? t('browser.off') : c.error ? (c.at ? t('browser.old', { age: since(c.at), reason: reason(c.error) }) : reason(c.error)) : c.at ? t('browser.read', { age: since(c.at) }) : t('browser.neverRead')
  return (
    <>
      <Card title={`${c.name}: ${t('browser.running')}`} note={note}
        actions={usable && c.can.open && !!c.sessions.length && <Button type="button" className="danger" onClick={() => { void send(`${at(c)}/stop`, 'POST', undefined, t('browser.stoppedAll')) }}>{t('browser.stopAll')}</Button>}
      >
        {!c.sessions.length ? <Empty>{t('browser.noneRunning')}</Empty> : (
          <ul className="list">
            {c.sessions.map((s) => (
              <li key={s.id}>
                <div>{name(s.profile)}<p className="m">{s.waiting ? t('browser.waiting', { reason: s.waiting }) : t('browser.working')} · {t('browser.startedAt', { age: since(s.started) })}</p></div>
                {usable && (
                  <div className="row wrap">
                    {c.can.live && <Button type="button" className="btn small" onClick={() => setOpen({ kind: 'watch', session: s.id })}>{t('browser.watch')}</Button>}
                    {s.waiting && <Button type="button" className="primary small" onClick={() => setOpen({ kind: 'resume', session: s.id })}>{t('browser.resume')}</Button>}
                    {c.can.open && <Button type="button" className="btn small" onClick={() => { void send(`${at(c)}/sessions/${s.id}`, 'DELETE', undefined, t('browser.stopped')) }}>{t('browser.stop')}</Button>}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title={t('browser.profiles')} actions={usable && c.can.edit && <Button type="button" className="primary" onClick={() => setOpen({ kind: 'edit', profile: null })}>{t('browser.add')}</Button>}>
        {!c.profiles.length ? <Empty>{t('browser.noProfiles')}</Empty> : (
          <ul className="list">
            {c.profiles.map((p) => (
              <li key={p.id}>
                <div>{p.name}<p className="m">{[tx(`browser.levelName.${p.level}`, p.level), p.route === 'direct' ? t('browser.routeDirect') : p.route, ...p.domains].join(' · ')}</p></div>
                {usable && (
                  <div className="row wrap">
                    {c.can.open && !c.sessions.some((s) => s.profile === p.id) && <Button type="button" className="btn small" onClick={() => { void send(`${at(c)}/profiles/${p.id}/session`, 'POST', undefined, t('browser.opened')) }}>{t('browser.open')}</Button>}
                    {c.can.edit && <Button type="button" className="btn small" onClick={() => setOpen({ kind: 'edit', profile: p })}>{t('browser.edit')}</Button>}
                    {c.can.edit && <Button type="button" className="danger small" onClick={() => setOpen({ kind: 'remove', profile: p })}>{t('browser.remove')}</Button>}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Repeats c={c} usable={usable} name={name} />
      <Card title={t('browser.activity')}>
        {!c.activity.length ? <Empty>{t('browser.noActivity')}</Empty> : (
          <ul className="list">
            {[...c.activity].reverse().slice(0, 20).map((e, i) => (
              <li key={i}>
                <div><code>{e.tool}</code><p className="m">{[name(e.profile), e.host, e.ok ? t('browser.ok') : t('browser.failed')].filter(Boolean).join(' · ')}</p></div>
                <span className="m">{since(e.at)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {open?.kind === 'edit' && <Edit c={c} from={open.profile} onClose={close} />}
      {open?.kind === 'watch' && <Watch c={c} session={open.session} onClose={close} />}
      {open?.kind === 'resume' && <Resume c={c} session={open.session} onClose={close} />}
      {open?.kind === 'remove' && (
        <Confirm title={t('browser.removeTitle', { name: open.profile.name })} text={t('browser.removeText')} action={t('browser.remove')} onClose={close}
          onYes={() => { void send(`${at(c)}/profiles/${open.profile.id}`, 'DELETE', undefined, t('browser.removed')) }} />
      )}
    </>
  )
}

/** The cloud browsers of the owner's computers, reached through the MCP hub. */
export default function Browser({ go }: PageProps) {
  const q = useLive<Data>('/api/m/browser/list')
  return (
    <>
      <PageHeader title={t('nav.browser')} lead={t('browser.lead')} />
      <Load q={q}>
        {({ hub, sources, connections }) => (
          <>
            {!!connections.length && <Sources sources={sources} now={Date.now()} />}
            {!hub && <p className="banner">{t('browser.hubOff')}</p>}
            {connections.map((c) => <Computer key={c.id} c={c} hub={hub} />)}
            {!connections.length && (
              <Card title={t('browser.setupTitle')} note={t('browser.setupLead')} actions={<NavLink className="aslink btn" to="/tools/computers" go={go}>{t('browser.openHub')}</NavLink>}>{null}</Card>
            )}
          </>
        )}
      </Load>
    </>
  )
}
