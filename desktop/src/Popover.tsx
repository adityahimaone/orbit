import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Badge } from '../../web/src/Logo'
import { call, on, tell, useAbout, useDoing } from './api'
import { MacTab } from './care'
import { c } from './careWords'
import { AskPage, HubTab, OpenPage } from './Hub'
import { clock, neverSetUp, screen, wantsSetUp } from './logic'
import { InboxList } from './Inbox'
import { TodayTab } from './Today'
import type { PopTab, View } from './types'
import { Button, Dot, Icon, IconButton, Notice, Section, Skeleton, useEscape } from './ui'
import { problem, since, w, whyDown } from './words'

const asTab = (s: string | null): PopTab | null => (s === 'today' || s === 'hub' || s === 'mac' ? s : null)

export type Sub = { ask: string } | { card: string } | null
export type Say = (text: string, undo?: () => Promise<unknown>) => void
const TOAST = 8000

export function Popover({ view }: { view: View }) {
  const t = w()
  const [asked, setTab] = useState(() => asTab(new URLSearchParams(location.search).get('tab')))
  // The owner's tabs, without the computer's where its monitor is off.
  const tabs = view.settings.tabs.filter((x) => x !== 'mac' || !view.settings.off.includes('monitor'))
  const tab: PopTab = asked && tabs.includes(asked) ? asked : (tabs[0] ?? 'today')
  const [sub, setSub] = useState<Sub>(null)
  const [box, setBox] = useState(false)
  const unread = view.inbox.filter((x) => !x.read).length
  const [toast, setToast] = useState<{ text: string; undo?: () => Promise<unknown>; at: number } | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const show = screen(view)
  const say: Say = (text, undo) => setToast({ text, undo, at: Date.now() })

  // The window is as tall as what is in it.
  useLayoutEffect(() => {
    const el = root.current!
    const watch = new ResizeObserver(() => tell('fit', { height: el.offsetHeight }))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  useEffect(() => on<string>('tab', (x) => { setTab(asTab(x)); setSub(null); setBox(false) }), [])
  useEffect(() => {
    if (!toast) return
    const x = setTimeout(() => setToast(null), TOAST)
    return () => clearTimeout(x)
  }, [toast])
  const mac = onMacOs()
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(mac ? e.metaKey : e.ctrlKey) || e.altKey || e.shiftKey) return
      const to = tabs[Number(e.key) - 1]
      if (to) { setTab(to); setSub(null); setToast(null) }
      else if (e.key === ',') tell('window', { page: 'computer' })
      else if (e.key === 'n' && !view.settings.off.includes('capture')) tell('capture')
      else return
      e.preventDefault()
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [tabs.join(), view.settings.off.join(), mac])
  useEscape(() => (box ? setBox(false) : sub ? setSub(null) : tell('close')))

  const ask = sub && 'ask' in sub ? view.snapshot?.agents?.asks.find((a) => a.run === sub.ask) : undefined
  const tree = sub && 'card' in sub ? view.trees.find((x) => x.card === sub.card) : undefined
  const inside = show === 'main' && (ask || tree)
  return (
    <div className="popover" ref={root}>
      {box ? (
        <header className="top"><IconButton label={t.back} icon="left" onClick={() => setBox(false)} /><h1>{t.inbox}</h1></header>
      ) : inside ? (
        <header className="top"><IconButton label={t.back} icon="left" onClick={() => setSub(null)} /><h1>{ask ? t.question : t.openHere}</h1></header>
      ) : (
        <header className="top">
          <Badge size={24} />
          <Tabs tab={tab} tabs={tabs} count={view.reach === 'live' || view.reach === 'offline' ? view.counts.problems + view.counts.asks : 0} pick={(x) => { setTab(x); setToast(null) }} />
          <span className="fill" />
          <span className="badged"><IconButton label={t.inbox} icon="bell" onClick={() => setBox(true)} />{unread > 0 && <span className="count">{unread}</span>}</span>
          <IconButton label={t.newCard} icon="plus" onClick={() => tell('capture')} disabled={view.settings.off.includes('capture')} />
          <IconButton label={t.settings} icon="set" onClick={() => tell('window', { page: 'computer' })} />
        </header>
      )}
      <div className="body" key={box ? 'box' : inside ? 'inside' : tab}>
        {box ? <InboxList view={view} /> : <>
          {!inside && show !== 'wait' && <News view={view} />}
          {!inside && tab !== 'hub' && tabs.includes('hub') && !view.settings.off.includes('hub') && <Needed view={view} show={() => setTab('hub')} />}
          {tab === 'mac' && !inside ? <MacTab view={view} /> : show === 'main' ? (
            ask ? <AskPage ask={ask} view={view} done={(x) => { setSub(null); say(x) }} />
            : tree ? <OpenPage view={view} tree={tree} done={(x) => { setSub(null); say(x) }} />
            : <>
                {view.reach === 'offline' && <Offline view={view} />}
                <Refused view={view} />
                {tab === 'today' ? <TodayTab view={view} say={say} open={setSub} /> : <HubTab view={view} say={say} open={setSub} />}
              </>
          ) : show === 'hidden' ? <Hidden view={view} /> : show === 'wait' ? <Skeleton /> : <Stuck view={view} />}
        </>}
      </div>
      {toast && (
        <div className="toast" role="status" key={toast.at}><span className="ok"><Icon name="okay" size={16} /></span><span className="fill">{toast.text}</span>
          {toast.undo && <Button small onClick={() => { const undo = toast.undo!; setToast(null); undo().then(() => say(t.web.said.undo), (e) => say(problem(String(e)))) }}>{t.web.do.undo}</Button>}
        </div>
      )}
      <Foot view={view} />
    </div>
  )
}

const onMacOs = () => navigator.userAgent.includes('Mac OS')

function Tabs({ tab, tabs, count, pick }: { tab: PopTab; tabs: PopTab[]; count: number; pick: (t: PopTab) => void }) {
  const t = w()
  const label = { mac: c().mac, today: t.today, hub: t.hub }
  return (
    <div className="seg" role="group" aria-label={t.view}>
      {tabs.map((x) => <button key={x} type="button" aria-pressed={tab === x} onClick={() => pick(x)}>{label[x]}{x === 'hub' && count > 0 && <span className="count">{count}</span>}</button>)}
    </div>
  )
}

/** What waits for a yes on this computer. It names nothing from Orbit, so it is there after a break too. */
function News({ view }: { view: View }) {
  const t = w(), u = view.update
  const { busy, error, run } = useDoing()
  return (
    <>
      {view.link?.waiting && !view.settings.off.includes('link') && <div className="strip mid"><span className="wrn"><Icon name="alert" size={17} /></span><div className="fill"><strong>{t.wantsChange}</strong><div className="n">{t.wantsChangeText}</div></div><Button small onClick={() => tell('window', { page: 'changes' })}>{t.review}</Button></div>}
      {u && (
        <div className="strip mid"><span className="act"><Icon name="out" size={17} /></span>
          <div className="fill"><strong>{t.ready(u.version)}</strong><div className="n">{error ? problem(error) : u.stage === 'busy' ? t.installing : u.stage === 'failed' ? t.notInstalled : t.readyText}</div></div>
          <Button small busy={!!busy || u.stage === 'busy'} onClick={() => run('update', () => call('update', { install: true }))}>{t.install}</Button>
        </div>
      )}
    </>
  )
}

/** An agent waits for the owner, whichever tab is open. The names stay out while titles are hidden. */
function Needed({ view, show }: { view: View; show: () => void }) {
  const t = w(), s = view.reach === 'live' ? view.snapshot : null
  const titles = s ? [...(s.approvals ?? []).map((a) => a.tool), ...(s.agents?.asks ?? []).map((a) => a.title)] : []
  const count = titles.length || (view.reach === 'live' || view.reach === 'hidden' ? view.counts.asks : 0)
  if (!count) return null
  return <div className="needed" role="status"><Dot tone="wrn" /><strong>{t.needsYou(count)}</strong><span className="fill cut n">{view.hidden ? '' : titles[0]}</span><Button small tone="ghost" onClick={show}>{t.showIt}</Button></div>
}

function Offline({ view }: { view: View }) {
  const t = w()
  return (
    <div className="strip" role="status"><span className="wrn"><Icon name="cloud" size={17} /></span>
      <div><strong>{t.offline(clock(view.read_at))}</strong><div className="n">{view.queued ? t.waits(view.queued) : t.nothingWaits}</div></div>
    </div>
  )
}

/** What Orbit refused after it was made offline. The words are the owner's, so they stay until the owner decides. */
function Refused({ view }: { view: View }) {
  const t = w()
  if (!view.refused.length) return null
  return (
    <Section title={t.refused}>
      {view.refused.slice(0, 3).map((r) => (
        <div className="row" key={r.id}><div className="words"><div className="t">{typeof r.args.title === 'string' ? r.args.title : t.op[r.op]}</div><div className="n">{problem(r.code)}</div></div>
          <Button small onClick={() => tell('settle', { id: r.id, again: true })}>{t.retry}</Button><Button small tone="ghost" onClick={() => tell('settle', { id: r.id, again: false })}>{t.dismiss}</Button></div>
      ))}
    </Section>
  )
}

function Hidden({ view }: { view: View }) {
  const t = w(), { today, asks, problems } = view.counts
  const [about] = useAbout()
  const { busy, error, run } = useDoing()
  return (
    <>
      <Notice icon="lock" title={t.hidden} text={t.hiddenText} error={error && problem(error)}>
        <Button tone="primary" icon="key" busy={!!busy} autoFocus onClick={() => run('unlock', () => call('unlock'))}>{t.show[about?.os ?? 'linux']}</Button>
      </Notice>
      <div className="three"><div><b>{today}</b>{t.countToday}</div><div><b>{asks}</b>{t.countAsks(asks)}</div><div><b>{problems}</b>{t.countProblems(problems)}</div></div>
    </>
  )
}

/** Nothing can be shown: orbit-link is off or paused, there is no connection, or Orbit said no. */
function Stuck({ view }: { view: View }) {
  const t = w()
  const [about] = useAbout()
  const { busy, error, run } = useDoing()
  const log = <Button onClick={() => tell('window', { page: 'computer' })}>{t.showLog}</Button>
  const again = <Button onClick={() => tell('window', { page: 'setup' })}>{t.enterAgain}</Button>
  switch (screen(view)) {
    case 'stopped':
      if (neverSetUp(view, about)) return <Notice icon="plug" title={t.notSetUp} text={t.notSetUpText}><Button tone="primary" onClick={() => tell('window', { page: 'setup' })}>{t.setUp}</Button></Notice>
      return (
        <Notice icon="plug" tone="dng" title={t.down} text={t.downText} error={(error || view.stuck) && whyDown(error || view.stuck)}>
          <Button tone="primary" busy={!!busy} onClick={() => run('start', () => call('start'))}>{t.start}</Button>{wantsSetUp(error || view.stuck) ? again : log}
        </Notice>
      )
    case 'paused':
      return <Notice icon="plug" tone="wrn" title={t.paused} text={t.pausedText} error={error && problem(error)}><Button tone="primary" busy={!!busy} onClick={() => run('resume', () => call('local', { op: 'resume', args: {} }))}>{t.resume}</Button></Notice>
    case 'offline':
      if (view.link?.broken) return <Notice icon="plug" tone="dng" title={t.offlineTitle} text={whyDown(view.link.broken)}>{wantsSetUp(view.link.broken) && again}{log}</Notice>
      return <Notice icon="cloud" tone="wrn" title={t.offlineTitle} text={t.offlineText}>{log}</Notice>
    default:
      return <Notice icon="shield" tone="wrn" title={t.refusedTitle} text={problem(view.reach)}><Button tone="primary" icon="external" onClick={() => tell('go', { to: '/tools/computers' })}>{t.openOrbit}</Button></Notice>
  }
}

function Foot({ view }: { view: View }) {
  const t = w(), now = useNow(10)
  const show = screen(view), live = view.reach === 'live', old = now - view.read_at
  const text = live ? (view.snapshot?.access === 'read' ? `${t.readOnly}, ${t.read(old < 60 ? t.justNow : t.ago(since(view.read_at, now)))}` : t.read(old < 60 ? t.justNow : t.ago(since(view.read_at, now)))) : view.reach === 'starting' ? t.reading : view.reach === 'offline' && view.read_at ? t.offlineSince(clock(view.read_at)) : show === 'refused' ? t.noAccess : show === 'paused' ? t.paused : t.noConnection
  return (
    <footer><Dot tone={live ? 'ok' : view.reach === 'offline' || view.reach === 'paused' ? 'wrn' : view.reach === 'starting' ? 'off' : 'dng'} /><span className="fill">{text}</span>
      {view.reach === 'offline' ? <Button small tone="ghost" icon="sync" onClick={() => tell('look')}>{t.again}</Button> : view.link?.origin && <Button small tone="ghost" icon="external" onClick={() => tell('go', { to: '/' })}>{t.openOrbit}</Button>}
    </footer>
  )
}

/** The time in seconds, new every `every` seconds. */
export function useNow(every = 20) {
  const [now, set] = useState(() => Math.floor(Date.now() / 1000))
  useEffect(() => {
    const x = setInterval(() => set(Math.floor(Date.now() / 1000)), every * 1000)
    return () => clearInterval(x)
  }, [every])
  return now
}

