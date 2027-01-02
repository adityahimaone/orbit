import { type ReactNode, useEffect, useState } from 'react'
import { Badge } from '../../web/src/Logo'
import { call, on, tell, useAbout, useDoing } from './api'
import { AppsPage, CleanPage, FansPage, FilesPage, MacPage, Sub, ToolsPage } from './care'
import { c, onWindows } from './careWords'
import { diff, neverSetUp, newerLink, wantsSetUp } from './logic'
import { useNow } from './Popover'
import type { About, Near, PopTab, SetUp, Settings, Timing, View, Waiting } from './types'
import { Button, Chip, Choice, Dot, Icon, IconButton, type IconName, Kbd, Line, Menu, Notice, Skeleton, Sure, Switch, Trouble } from './ui'
import { problem, since, span, w, whyDown } from './words'

import { BarPage } from './Bar'
import { DevPage } from './Dev'
import { NotifyPage } from './Notify'
import { ClipboardPage } from './Clipboard'
import { RulesPage } from './Rules'

const PAGES = ['setup', 'computer', 'changes', 'mac', 'clean', 'files', 'apps', 'tools', 'fans', 'dev', 'rules', 'clipboard', 'bar', 'notify', 'modules', 'touchbar', 'general'] as const
/** Pages that only a Mac has: Windows has no way to the fan, and no room for text in its tray. */
const MAC: readonly string[] = ['fans', 'bar']
/** Pages about the computer itself, named by the words of those pages. */
const CARE: readonly string[] = ['mac', 'clean', 'files', 'apps', 'tools', 'fans']
type Page = (typeof PAGES)[number]
const ICON: Record<Page, IconName> = { mac: 'pulse', clean: 'shield', files: 'board', apps: 'plug', tools: 'code', fans: 'sync', dev: 'code', rules: 'flag', clipboard: 'board', bar: 'size', notify: 'bell', setup: 'key', computer: 'dev', changes: 'code', modules: 'plug', touchbar: 'side', general: 'set' }
const asPage = (s: string | null): Page => (PAGES.includes(s as Page) ? (s as Page) : 'computer')

export type Shared = { view: View; about: About | null; reread: () => void }

export function Main({ view }: { view: View }) {
  const t = w()
  const [page, go] = useState<Page>(() => asPage(new URLSearchParams(location.search).get('page')))
  const [about, reread] = useAbout()
  useEffect(() => on<string>('page', (p) => go(asPage(p))), [])
  const shared = { view, about, reread }
  // Once the computer is set up, the page is only listed while it is open.
  const pages = PAGES.filter((p) => (p !== 'touchbar' || about?.os === 'macos') && (!MAC.includes(p) || about?.os === 'macos') && (p !== 'setup' || page === 'setup' || (about && !about.installed)))
  const Body = { setup: SetUpPage, computer: Computer, changes: Changes, mac: onMac(MacPage), clean: onMac(CleanPage), files: onMac(FilesPage), apps: onMac(AppsPage), tools: onMac(ToolsPage), fans: onMac(FansPage), dev: DevPage, rules: RulesPage, clipboard: ClipboardPage, bar: onMac(BarPage), notify: NotifyPage, modules: Modules, touchbar: Touch, general: General }[page]
  const label = (p: Page) => (p === 'clipboard' ? t.clips.title : p === 'bar' ? t.bar : p === 'notify' ? t.notes : CARE.includes(p) ? c()[p as 'mac'] : p === 'dev' ? t.developer : t[p as 'computer'])
  return (
    <div className="main">
      <nav aria-label={t.settings}>
        <div className="brand"><Badge size={24} /><span>{'Orbit'}</span></div>
        {pages.map((p) => (
          <button key={p} type="button" aria-current={p === page ? 'page' : undefined} onClick={() => go(p)}><Icon name={ICON[p]} size={17} /><span className="fill">{label(p)}</span>{p === 'changes' && view.link?.waiting && <span className="count">{'1'}</span>}</button>
        ))}
        <span className="fill" />
        <div className="state"><Dot tone={view.link?.connected ? 'ok' : view.link ? 'wrn' : 'dng'} />{view.link?.connected ? t.connected : view.reach === 'starting' ? t.reading : t.notConnected}</div>
      </nav>
      <main key={page}><Body {...shared} /></main>
    </div>
  )
}

/** A page of the computer with the settings it may change. Made once for each, so that it keeps its state. */
const made = new Map<unknown, (p: Shared) => ReactNode>()
function onMac(Body: typeof MacPage) {
  let page = made.get(Body)
  if (!page) {
    page = function OnMac(p: Shared) {
      const { save, error } = useSettings(p)
      return <Body view={p.view} save={save} error={error || ''} />
    }
    made.set(Body, page)
  }
  return page
}

const Head = ({ title, text, children }: { title: string; text?: string; children?: ReactNode }) => <header className="head"><div><h1>{title}</h1>{text && <p className="n">{text}</p>}</div>{children && <div className="acts">{children}</div>}</header>
const Fact = ({ label, value, note, children }: { label: string; value: ReactNode; note?: ReactNode; children?: ReactNode }) => <div className="fact"><dt>{label}</dt><dd><div>{value}</div>{note && <div className="n">{note}</div>}</dd>{children}</div>

function Computer({ view, about, reread }: Shared) {
  const t = w(), now = useNow(), l = view.link
  const { busy, error, run } = useDoing()
  const [log, setLog] = useState<string[] | null>(null)
  const [said, say] = useState('')
  const up = !!l
  useEffect(() => {
    const read = () => { (up ? call<{ lines: string[] }>('local', { op: 'log', args: {} }).then((r) => r.lines) : call<string[]>('last_log')).then(setLog, () => setLog([])) }
    read()
    const x = setInterval(read, 5000)
    return () => clearInterval(x)
  }, [up])
  const local = (op: string) => run(op, () => call('local', { op, args: {} }))
  if (view.reach === 'starting') return <Skeleton />
  if (!l && neverSetUp(view, about)) return <Notice icon="plug" title={t.notSetUp} text={t.notSetUpText}><Button tone="primary" onClick={() => tell('window', { page: 'setup' })}>{t.setUp}</Button></Notice>
  const upgrade = () => run('engine', async () => { await call('set_up', { op: 'install', args: {} }); reread(); say(t.linkUpdated) })
  const again = <Button onClick={() => tell('window', { page: 'setup' })}>{t.enterAgain}</Button>
  if (!l) {
    const code = error || view.stuck
    return (
      <>
        <Notice icon="plug" tone="dng" title={t.down} text={t.downText} error={code && whyDown(code)}><Button tone="primary" busy={!!busy} onClick={() => run('start', () => call('start'))}>{t.start}</Button>{wantsSetUp(code) && again}</Notice>
        {!!log?.length && <Log label={t.lastLog} lines={log} />}
      </>
    )
  }
  const access = view.snapshot?.access
  const u = view.update, fresh = newerLink(about, l)
  const look = async () => { if (await run('update', () => call('update', { install: false }))) { say(t.looked); setTimeout(() => say(''), 4000) } }
  const refused = !['live', 'offline', 'paused', 'starting', 'stopped'].includes(view.reach)
  return (
    <>
      <Head title={l.host} text={t.shares}>
        <Button icon="sync" busy={busy === 'restart'} onClick={async () => { if (await local('restart')) { say(t.restarted); setTimeout(() => say(''), 4000) } }}>{t.restart}</Button>
        <Button busy={busy === 'pause' || busy === 'resume'} onClick={() => local(l.paused ? 'resume' : 'pause')}>{l.paused ? t.resume : t.pause}</Button>
      </Head>
      <div className="pad"><Trouble text={error && problem(error)} /><div role="status" className="n">{said}</div></div>
      <dl className="pad">
        <Fact label={t.connection} value={l.paused ? t.paused : l.connected ? t.connectedFor(since(l.since, now)) : t.waitsFor(since(l.since, now))} note={l.connected || l.paused ? undefined : <>{l.broken ? whyDown(l.broken) : t.trying}</>}>{wantsSetUp(l.broken ?? '') && again}</Fact>
        <Fact label={t.access} value={access === 'words' ? t.accessWords : access === 'write' ? t.accessWrite : access === 'read' ? t.accessRead : refused ? problem(view.reach) : t.accessNone} note={t.accessNote}>{l.origin && <Button small icon="external" onClick={() => tell('go', { to: '/tools/computers' })}>{t.change}</Button>}</Fact>
        <Fact label={t.shared} value={t.sharedCount(l.workspaces?.length ?? 0, l.servers ?? 0, l.terminals ?? 0)} note={t.fromFile} />
        <Fact label={t.stay} value={view.settings.off.includes('awake') ? t.stayOff : t.stayOn} note={t.stayNote(l.runs.length)} />
        <Lid settings={view.settings} />
        {l.connected && <SendSetUp />}
        <Fact label={t.version} value={t.versions(about?.version ?? '', l.version)} note={fresh ? t.newerLink : u ? (u.stage === 'busy' ? t.installing : u.stage === 'failed' ? t.notInstalled : t.ready(u.version)) : undefined}>
          {fresh ? <Button small busy={busy === 'engine'} onClick={upgrade}>{t.updateLink}</Button>
            : u ? <Button small tone="primary" busy={busy === 'update' || u.stage === 'busy'} onClick={() => run('update', () => call('update', { install: true }))}>{t.install}</Button>
            : view.settings.off.includes('updates') ? <Button small icon="external" onClick={() => tell('go', { to: 'https://github.com/adityahimaone/orbit/releases' })}>{t.releases}</Button>
            : <Button small busy={busy === 'update'} onClick={look}>{t.look}</Button>}
        </Fact>
      </dl>
      <Log label={t.log} lines={log} />
    </>
  )
}

/** Keeps a Mac working with its lid closed, through the helper that asks for the password once. */
function Lid({ settings: s }: { settings: View['settings'] }) {
  const t = w()
  const { busy, error, run } = useDoing()
  const [helper, setHelper] = useState<{ running: boolean; old: boolean } | null>(null)
  const [mac, setMac] = useState(false)
  const [lost, setLost] = useState('')
  const read = () => call<{ os: string }>('about').then((a) => { setMac(a.os === 'macos'); if (a.os === 'macos') return call<{ helper: { running: boolean; old: boolean } }>('mac_about', { processes: false }).then((c) => setHelper(c.helper)) }).catch((e) => setLost(String(e)))
  useEffect(() => { void read() }, [])
  if (!mac) return null
  const ready = !!helper?.running && !helper.old
  const save = (v: Partial<View['settings']>) => run('lid', () => call('save', { settings: { ...s, ...v } }))
  return (
    <>
      <Fact label={t.lid} value={s.lid ? (ready ? t.lidOn : t.lidNeedsHelper) : t.stayOff} note={error || lost ? problem(error || lost) : t.lidNote}>
        {!ready && <Button small busy={busy === 'helper'} onClick={async () => { if (await run('helper', () => call('helper_install'))) await read() }}>{t.lidInstall}</Button>}
        <Switch label={t.lid} on={s.lid} disabled={!ready && !s.lid} onChange={(lid) => void save({ lid })} />
      </Fact>
      {s.lid && <Fact label={t.lidReady} value={s.lid_ready ? t.lidOn : t.stayOff} note={t.lidReadyNote}><Switch label={t.lidReady} on={s.lid_ready} onChange={(lid_ready) => void save({ lid_ready })} /></Fact>}
      {s.lid && <Fact label={t.lidBattery} value={s.lid_battery ? t.lidOn : t.stayOff} note={t.lidBatteryNote}><Switch label={t.lidBattery} on={s.lid_battery} onChange={(lid_battery) => void save({ lid_battery })} /></Fact>}
    </>
  )
}

/** The newest line comes first. */
const Log = ({ label, lines }: { label: string; lines: string[] | null }) => <div className="log" role="log" aria-label={label} tabIndex={0}>{lines === null ? '' : lines.length ? [...lines].reverse().map((x, i) => <div key={i}>{x}</div>) : w().noLog}</div>

/** Hands the setup of this computer to another one of the owner. */
function SendSetUp() {
  const t = w()
  const [near, setNear] = useState<Near[] | null>(null)
  const [sent, setSent] = useState<{ name: string; code: string } | null>(null)
  const { busy, error, run } = useDoing()
  const look = () => run('near', async () => { setSent(null); setNear(await call<Near[]>('near')) })
  const send = (n: Near) => run(n.id, async () => { setSent({ name: n.name, code: await call<string>('hand_over', { id: n.id }) }) })
  return (
    <Fact label={t.another} value={sent ? t.sent(sent.name) : near && !near.length ? t.noNear : t.anotherText} note={<>
      {sent && <><div className="code" role="status">{sent.code}</div>{t.sentNext}</>}
      {!sent && !!near?.length && <div className="acts">{near.map((n) => <Button key={n.id} icon="dev" busy={busy === n.id} disabled={!!busy} onClick={() => send(n)}>{t.sendTo(n.name)}</Button>)}</div>}
      <Trouble text={error && problem(error)} />
    </>}>
      {(!near?.length || sent) && <Button small busy={busy === 'near'} onClick={look}>{t.setUpAnother}</Button>}
    </Fact>
  )
}

/** Waits for a setup from another computer and opens it with the code. */
function TakeSetUp({ done }: { done: (s: SetUp) => void }) {
  const t = w()
  const [step, setStep] = useState<'idle' | 'waits' | 'came'>('idle')
  const [code, setCode] = useState('')
  const { busy, error, run } = useDoing()
  useEffect(() => {
    if (step !== 'waits') return
    let on = true
    const look = () => { call<boolean>('handed').then((yes) => { if (on && yes) setStep('came') }, () => {}) }
    look()
    const x = setInterval(look, 2000)
    return () => { on = false; clearInterval(x) }
  }, [step])
  const take = () => run('take', async () => {
    const got = await call<SetUp>('take_over', { code })
    setCode('')
    done(got)
    await call('set_up', { op: 'install', args: {} })
  })
  return (
    <section className="pad hand">
      <h2>{t.handIn}</h2>
      <p className="n" role="status">{step === 'came' ? t.handCame : step === 'waits' ? t.handInHow : t.handInText}</p>
      {step === 'came' ? (
        <form onSubmit={(e) => { e.preventDefault(); void take() }}>
          <Line label={t.code} value={code} hint="XXXX-XXXX-XXXX" autoFocus onChange={setCode} />
          <Button type="submit" tone="primary" busy={!!busy} disabled={!code.trim()}>{t.connect}</Button>
        </form>
      ) : <div className="acts"><Button tone="primary" busy={step === 'waits'} onClick={() => setStep('waits')}>{step === 'waits' ? t.handWaits : t.handWait}</Button></div>}
      <Trouble text={error && whyDown(error)} />
    </section>
  )
}

/** Sets up orbit-link on a computer that has none, in the order in which the steps need each other. */
function SetUpPage({ view, about, reread }: Shared) {
  const t = w()
  const [s, set] = useState<SetUp | null | undefined>()
  const [url, setUrl] = useState('')
  const [id, setId] = useState('')
  const [secret, setSecret] = useState('')
  const [copied, setCopied] = useState(false)
  const saving = useDoing(), starting = useDoing()
  useEffect(() => { call<SetUp>('set_up', { op: 'about', args: {} }).then((r) => { set(r); setUrl(r.url) }, () => set(null)) }, [])
  if (s === undefined) return <Skeleton />
  if (!s) return <Notice icon="plug" title={t.noEngine} text={t.noEngineText}><Button icon="external" onClick={() => tell('go', { to: 'https://github.com/adityahimaone/orbit/blob/main/docs/DEPLOY.md' })}>{t.guide}</Button></Notice>
  const saved = !!s.key && !!s.url && s.id && s.secret, on = !!view.link?.connected
  const save = () => saving.run('save', async () => { set(await call<SetUp>('set_up', { op: 'setup', args: { url, id, secret } })); setId(''); setSecret('') })
  const page = <Button icon="external" onClick={() => tell('go', { to: `${s.url}/tools/computers` })}>{t.openComputers}</Button>
  return (
    <>
      <Head title={t.setUp} text={t.setUpText} />
      {!on && <><TakeSetUp done={(got) => { set(got); setUrl(got.url); reread() }} /><h2 className="pad or">{t.orByHand}</h2></>}
      <ol className="pad steps">
        <li data-done={saved || undefined}>
          <h2>{t.stepAddress}</h2><p className="n">{t.stepAddressText}</p>
          <form onSubmit={(e) => { e.preventDefault(); void save() }}>
            <Line label={t.address} value={url} hint="https://orbit.example.com" autoFocus={!saved} onChange={setUrl} />
            <Line label={t.accessId} value={id} hint={s.id ? t.isSaved : ''} onChange={setId} />
            <Line label={t.accessSecret} value={secret} hint={s.secret ? t.isSaved : ''} secret onChange={setSecret} />
            <Trouble text={saving.error && problem(saving.error)} />
            <Button type="submit" tone={saved ? 'plain' : 'primary'} busy={!!saving.busy} disabled={!url.trim() || (!id.trim() && !s.id) || (!secret.trim() && !s.secret)}>{t.saveValues}</Button>
          </form>
        </li>
        <li aria-disabled={!saved || undefined}>
          <h2>{t.stepKey}</h2><p className="n">{t.stepKeyText}</p>
          {saved && <><code className="key">{s.key}</code><div className="acts"><Button icon="copy" onClick={() => { call('copy', { text: s.key }).then(() => setCopied(true), () => {}) }}><span aria-live="polite">{copied ? t.keyCopied : t.copyKey}</span></Button>{page}</div></>}
        </li>
        <li aria-disabled={!saved || undefined} data-done={on || undefined}>
          <h2>{t.stepStart}</h2><p className="n">{t.stepStartText}</p>
          <Trouble text={(starting.error || view.link?.broken) && whyDown(starting.error || view.link?.broken || '')} />
          {saved && <div className="acts"><Button tone={on ? 'plain' : 'primary'} busy={!!starting.busy} onClick={() => starting.run('install', async () => { await call('set_up', { op: 'install', args: {} }); reread() })}>{t.startLink}</Button><span className="n" role="status">{on ? t.connected : view.link ? t.waitsForOrbit : ''}</span></div>}
        </li>
        <li aria-disabled={!on || undefined}>
          <h2>{t.stepAllow}</h2><p className="n">{t.stepAllowText}</p>
          {on && <div className="acts">{page}</div>}
        </li>
      </ol>
    </>
  )
}

function Changes({ view, about }: Shared) {
  const t = w(), now = useNow()
  const [c, set] = useState<Waiting | null | undefined>()
  const [said, say] = useState('')
  const { busy, error, run } = useDoing()
  const waiting = view.link?.waiting
  useEffect(() => { call<Waiting | null>('local', { op: 'changes', args: {} }).then(set, () => set(null)) }, [waiting])
  if (c === undefined) return <Skeleton />
  if (!c) return <Notice icon="code" title={said || t.noChanges} text={t.noChangesText} />
  const lines = diff(c.before, c.after)
  const plus = lines.filter((l) => l?.sign === '+').length, minus = lines.filter((l) => l?.sign === '-').length
  const settle = async (op: 'apply' | 'discard') => { if (await run(op, () => call('local', { op, args: { hash: c.hash } }))) { say(op === 'apply' ? t.applied : t.discarded); set(null) } }
  const names = (c.changes ?? []).map((x) => `${t.kind[x.kind]} ${t.part[x.part] ?? x.part}${x.name ? ` ${x.name}` : ''}`)
  return (
    <>
      <Head title={names.length === 1 ? names[0] : t.changesTitle} text={t.asked(since(c.at, now))} />
      <div className="grow">
        {names.length > 1 && <ul className="names">{names.map((n) => <li key={n}>{n}</li>)}</ul>}
        {c.problem ? <div className="alert dng"><Icon name="fail" /><div><strong>{t.noFit}</strong><div>{c.problem}</div></div></div>
          : c.changes?.some((x) => x.opens) && <div className="alert wrn"><Icon name="alert" /><div><strong>{t.opens}</strong><div>{t.opensText}</div></div></div>}
        <div className="diff" role="region" aria-label={t.whole} tabIndex={0}>
          <header><span>{t.whole}</span><span>{[plus && t.added(plus), minus && t.removed(minus)].filter(Boolean).join(', ')}</span></header>
          <pre>{lines.map((l, i) => (l ? <div key={i} className={l.sign === '+' ? 'plus' : l.sign === '-' ? 'minus' : ''}><span>{l.sign}</span>{l.text}</div> : <div key={i} className="gap">{'⋯ '}{t.skipped}</div>))}</pre>
        </div>
      </div>
      <Trouble text={error && problem(error)} />
      <footer className="decide">
        <Sure label={t.discard} sure={t.discardSure} busy={busy === 'discard'} onYes={() => settle('discard')} /><span className="fill" />
        <Button onClick={() => tell('close')}>{t.later}</Button>{!c.problem && <Button tone="primary" icon="key" busy={busy === 'apply'} onClick={() => settle('apply')}>{t.apply[about?.os ?? 'linux']}</Button>}
      </footer>
    </>
  )
}

/** Saves a part of the settings and keeps the code when that fails. */
export function useSettings({ view, reread }: Shared) {
  const doing = useDoing()
  const save = async (part: Partial<Settings>) => { await doing.run('save', () => call('save', { settings: { ...view.settings, ...part } })); reread() }
  return { s: view.settings, save, error: doing.error && problem(doing.error) }
}

const MODULE_ICON: Record<string, IconName> = { monitor: 'pulse', care: 'shield', fans: 'sync', dev: 'code', rules: 'flag', today: 'today', focus: 'clock', notify: 'bell', exit: 'cloud', updates: 'sync', hub: 'home', capture: 'plus', open: 'code', awake: 'sun', link: 'plug', touchbar: 'side' }

function Modules(p: Shared) {
  const t = w(), { s, save, error } = useSettings(p)
  const toggle = (id: string, on: boolean) => save({ off: on ? s.off.filter((x) => x !== id) : [...s.off, id] })
  return (
    <>
      <Head title={t.modules} text={t.modulesText} />
      <div className="pad"><Trouble text={error} />
        {p.about?.modules.map((m) => {
          const [name, said] = t.module[m.id] ?? [m.id, ''], text = onWindows() ? said.replace('Trash', 'Recycle Bin') : said
          return <div className="module" key={m.id}><Icon name={MODULE_ICON[m.id] ?? 'plug'} size={19} /><div className="words"><div className="t">{name}</div><div className="n">{text}</div></div><Chip tone={['access', 'private', 'deletes', 'root'].includes(m.scope) ? 'wrn' : ''}>{t.scope[m.scope]}</Chip><Switch label={name} on={!s.off.includes(m.id)} onChange={(on) => toggle(m.id, on)} /></div>
        })}
      </div>
    </>
  )
}

export const Setting = ({ label, note, children }: { label: string; note?: ReactNode; children?: ReactNode }) => <div className="module"><div className="words"><div className="t">{label}</div>{note && <div className="n">{note}</div>}</div>{children}</div>

function Touch(p: Shared) {
  const t = w(), { s, save, error } = useSettings(p)
  const touch = p.about?.touch
  if (!touch) return <Skeleton />
  if (!touch.model) return <Notice icon="side" title={t.noTouch} text={t.noTouchText} />
  const on = !s.off.includes('touchbar'), web = t.web.do
  // The same words as in src-tauri/src/modules, with made-up titles left out.
  const keys = [[], [t.openHere, web.later, web.tomorrow, t.plusCard, t.hub], [t.join], ['main', 'develop', t.open], [t.open, t.holdStop]]
  return (
    <>
      <Head title={t.touchbar} text={t.touchText} />
      <div className="pad"><Trouble text={error} />
        <Setting label={t.touchbar}><Switch label={t.touchbar} on={on} onChange={(x) => save({ off: x ? s.off.filter((m) => m !== 'touchbar') : [...s.off, 'touchbar'] })} /></Setting>
        <Setting label={t.always} note={touch.strip ? t.alwaysNote : t.noStrip}><Switch label={t.always} on={s.touch_always && touch.strip} disabled={!on || !touch.strip} onChange={(x) => save({ touch_always: x })} /></Setting>
        {t.bars.map(([name, text], i) => (
          <div className="bar" key={name}><div><strong>{name}</strong> <span className="n">{text}</span></div>
            <div className="strip-view" aria-hidden="true"><Kbd keys="esc" /><span className="fill" />{i === 0 ? <kbd className="blue"><Badge size={16} />{p.view.counts.today || 3}</kbd> : keys[i].map((k, j) => <kbd key={k} className={i === 4 ? (j ? 'hold' : '') : j === 0 ? 'blue' : ''}>{k}</kbd>)}</div>
          </div>
        ))}
      </div>
    </>
  )
}

const HOTKEYS = ['Ctrl+Alt+O', 'Ctrl+Alt+Space', 'CmdOrCtrl+Shift+Space', '']
const COMMAND_KEYS = ['Ctrl+Alt+K', 'Ctrl+Alt+P', 'CmdOrCtrl+Shift+K', '']
const HIDE = [60, 300, 900, 1800]

/** Which tabs the popover has, in which order. The first one opens. */
function Tabs({ tabs, mac, save }: { tabs: PopTab[]; mac: boolean; save: (tabs: PopTab[]) => void }) {
  const t = w()
  const all: PopTab[] = mac ? ['mac', 'today', 'hub'] : ['today', 'hub']
  const label = { mac: c().mac, today: t.today, hub: t.hub }
  const shown = tabs.filter((x) => all.includes(x))
  const hidden = all.filter((x) => !shown.includes(x))
  const up = (x: PopTab) => { const at = shown.indexOf(x), next = [...shown]; next.splice(at, 1); next.splice(at - 1, 0, x); save(next) }
  // Today and Hub are not both hidden.
  const last = (x: PopTab) => x !== 'mac' && shown.filter((y) => y !== 'mac').length === 1 && shown.includes(x)
  return (
    <>
      <Setting label={t.tabs} note={t.tabsNote}><div /></Setting>
      {[...shown, ...hidden].map((x, at) => (
        <div className="module child" key={x}>
          <div className="words"><div className="t">{label[x]}</div>{at === 0 && <div className="n">{t.opensFirst}</div>}</div>
          {shown.includes(x) && at > 0 && <IconButton label={t.earlier(label[x])} icon="up" onClick={() => up(x)} />}
          <Switch label={label[x]} on={shown.includes(x)} disabled={last(x)} onChange={(on) => save(on ? [...shown, x] : shown.filter((y) => y !== x))} />
        </div>
      ))}
    </>
  )
}

/** How long the dropdown took to open on this computer. */
function Timings() {
  const t = w()
  const [x, set] = useState<{ cold: Timing; warm: Timing } | null>(null)
  useEffect(() => { call<{ cold: Timing; warm: Timing }>('latency_stats').then(set, () => {}) }, [])
  if (!x) return null
  const line = (v: Timing) => (v.p50 === null || v.p95 === null ? t.openNone : t.openTimes(v.p50, v.p95, v.n, v.late))
  return <Setting label={t.opening} note={<>{t.openWarm}: {line(x.warm)}<br />{t.openCold}: {line(x.cold)}</>} />
}

function General(p: Shared) {
  const t = w(), { s, save, error } = useSettings(p), a = p.about, mac = a?.os === 'macos'
  const auto = useDoing()
  const key = (k: string) => (k === '' ? t.none : k.split('+').map((x) => (mac ? { Ctrl: '⌃', Alt: '⌥', Shift: '⇧', CmdOrCtrl: '⌘' }[x] : x === 'CmdOrCtrl' ? 'Ctrl' : undefined) ?? x).join(mac ? ' ' : ' + '))
  const os = a?.os ?? 'linux', asks = s.hide_after > 0
  const program = (label: string, list: { id: string; name: string }[] | undefined, own: string, part: 'editor' | 'terminal') => {
    const now = list?.find((x) => x.id === own) ?? list?.[0]
    return list && list.length > 0 && now && <Setting label={label}><Menu label={label} value={now.name} items={list.map((x) => ({ label: x.name, on: x.id === now.id, run: () => save({ [part]: x.id }) }))} /></Setting>
  }
  return (
    <>
      <Head title={t.general} />
      <div className="pad"><Trouble text={error || (auto.error && problem(auto.error))} />
        <Setting label={t.language}><Choice label={t.language} value={s.lang} options={[{ id: 'en', label: 'English' }, { id: 'id', label: 'Bahasa Indonesia' }]} onPick={(lang) => save({ lang })} /></Setting>
        <Setting label={t.theme}><Choice label={t.theme} value={s.theme} options={(['system', 'dark', 'light'] as const).map((id) => ({ id, label: t.themes[id] }))} onPick={(theme) => save({ theme })} /></Setting>
        <Setting label={t.commandKey} note={t.commandNote}><Menu label={t.commandKey} value={key(s.command_key)} items={COMMAND_KEYS.map((k) => ({ label: key(k), on: k === s.command_key, run: () => save({ command_key: k }) }))} /></Setting>
        <Setting label={t.hotkey} note={t.hotkeyNote}><Menu label={t.hotkey} value={key(s.hotkey)} items={HOTKEYS.map((k) => ({ label: key(k), on: k === s.hotkey, run: () => save({ hotkey: k }) }))} /></Setting>
        <Setting label={t.selection} note={s.selection && a && !a.selection ? t.selectionAsk : t.selectionNote[a?.os ?? 'linux']}><Switch label={t.selection} on={s.selection} onChange={async (on) => { await save({ selection: on }); if (on) { await call('allow_selection').catch(() => {}); p.reread() } }} /></Setting>
        <Setting label={t.keep} note={t.keepNote}><Switch label={t.keep} on={s.keep} onChange={(keep) => save({ keep })} /></Setting>
        {program(t.editorPick, a?.editors, s.editor, 'editor')}
        {program(t.terminalPick, a?.terminals, s.terminal, 'terminal')}
        <Tabs tabs={s.tabs} mac={mac || a?.os === 'windows'} save={(tabs) => save({ tabs })} />
        {Object.entries(c().tiles).filter(([id]) => mac || id !== 'fan').map(([id, name]) => <Setting key={id} label={name} note={c().widgets}><Switch label={name} on={!s.hidden_tiles.includes(id)} onChange={(on) => save({ hidden_tiles: on ? s.hidden_tiles.filter((x) => x !== id) : [...s.hidden_tiles, id] })} /></Setting>)}
        <Setting label={t.keepReady} note={t.keepReadyNote}><Switch label={t.keepReady} on={s.keep_ready} onChange={(keep_ready) => save({ keep_ready })} /></Setting>
        <Timings />
        <Setting label={t.autostart} note={t.autostartNote}><Switch label={t.autostart} on={!!a?.autostart} onChange={async (on) => { await auto.run('auto', () => call('autostart', { on })); p.reread() }} /></Setting>
        <Sub>{t.privacy}</Sub>
        <Setting label={t.askBack[os]} note={t.askBackNote}><Switch label={t.askBack[os]} on={asks} onChange={(on) => save({ hide_after: on ? 300 : 0 })} /></Setting>
        {asks && <Setting label={t.breakAfter}><Menu label={t.breakAfter} value={span(s.hide_after / 60)} items={HIDE.map((n) => ({ label: span(n / 60), on: n === s.hide_after, run: () => save({ hide_after: n }) }))} /></Setting>}
        <Setting label={t.alwaysChange}><Chip>{t.alwaysAsks}</Chip></Setting>
        <Setting label={t.alwaysSend}><Chip>{t.alwaysAsks}</Chip></Setting>
        <Setting label={t.webLocks} note={t.webLocksNote}>{p.view.link?.origin && <Button small icon="external" onClick={() => tell('go', { to: '/settings/locks' })}>{t.openLocks}</Button>}</Setting>
      </div>
    </>
  )
}
