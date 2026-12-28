import { useEffect, useState } from 'react'
import { call, tell, useAbout, useDoing } from './api'
import { cardPath, clock, filled, harness, mayWrite, pick, type Reply, stale, urgentFirst } from './logic'
import { type Say, type Sub, useNow } from './Popover'
import type { Ask, Asked, Exits, Source, Tree, View } from './types'
import { Button, Chip, Dot, Icon, IconButton, type IconName, Line, Menu, Notice, Row, Section, Sure, Trouble } from './ui'
import { problem, since, span, w } from './words'

const FEW = 4
/** Whether at least one of the questions can be answered here. */
const here = (a: Ask, own: boolean) => own || a.options.length > 0 || a.rest.some((q) => q.options.length > 0)

export function HubTab({ view, say, open }: { view: View; say: Say; open: (s: Sub) => void }) {
  const t = w(), now = useNow(), s = view.snapshot!
  const [about] = useAbout()
  const os = about?.os ?? 'linux'
  if (view.settings.off.includes('hub')) return <Notice icon="home" title={t.modOff}><Button onClick={() => tell('window', { page: 'modules' })}>{t.turnOn}</Button></Notice>
  const live = view.reach === 'live', write = mayWrite(view)
  const { problems, devices, apps } = s.hub, a = s.agents
  const waits = (s.approvals ?? []).filter((x) => x.until > now)
  // Orbit lists those among the problems too.
  const needs = urgentFirst(s).filter((n) => !waits.length || !n.key.startsWith('tools:approval:'))
  const act = (op: string, args: object, done: string) => { call<{ queued?: boolean }>('act', { op, args }).then((r) => say(r.queued ? t.kept : done), (e) => say(problem(String(e)))) }
  const more = (n: number, to: string) => n > 0 && <button type="button" className="link" onClick={() => tell('go', { to })}>{t.more(n)}</button>
  const runs = view.link?.runs.length ?? 0
  const online = devices?.nodes.filter((d) => d.online).length ?? 0
  return (
    <>
      {waits.length > 0 && (
        <Section title={t.approvals} side={more(waits.length - FEW, '/tools')}>
          {waits.slice(0, FEW).map((x) => (
            <Row key={x.id} icon="shield" tone={x.dangerous ? 'dng' : 'act'} title={x.tool} note={<><span className={x.dangerous ? 'dng' : 'act'}>{x.dangerous ? t.risky : t.waitsForYou}</span>, {x.agent}, {t.endsIn(span(Math.max(1, Math.floor((x.until - now) / 60))))}</>}>
              {write && live && <Sure small label={t.deny} sure={t.denySure} onYes={() => act('deny', { approval: x.id }, t.denied)} />}
              <Button small tone="primary" onClick={() => tell('go', { to: x.href })}>{t.review}</Button>
            </Row>
          ))}
        </Section>
      )}
      <Section title={t.needs} side={more(problems - Math.min(FEW, needs.length), '/')}>
        {needs.length === 0 && <p className="n">{t.noNeeds}</p>}
        {needs.slice(0, FEW).map((n) => (
          <Row key={n.key} icon={n.severity === 'danger' ? 'fail' : 'alert'} tone={n.severity === 'danger' ? 'dng' : 'wrn'} title={n.title} note={<span className={n.severity === 'danger' ? 'dng' : 'wrn'}>{n.severity === 'danger' ? t.urgent : t.warn}</span>}>
            {write && <IconButton label={`${t.snooze}: ${n.title}`} icon="clock" onClick={() => act('snooze', { key: n.key }, t.snoozed)} />}
            <Button small onClick={() => tell('go', { to: n.href })}>{t.open}</Button>
          </Row>
        ))}
      </Section>
      {a && (
        <Section title={t.agents} side={a.reviews > 0 && <button type="button" className="link" onClick={() => tell('go', { to: '/kanban' })}>{t.reviews(a.reviews)}</button>}>
          {a.asks.length + a.active.length === 0 && <p className="n">{t.noAgents}</p>}
          {a.asks.map((q) => (
            <Row key={q.run} icon="chat" tone="act" title={q.question} note={<><span className="act">{t.asks}</span>, {harness(q.harness)}, {since(q.at, now)}</>}>
              {here(q, s.access === 'words') && write && live ? <Button small tone="primary" onClick={() => open({ ask: q.run })}>{t.answer}</Button> : <Button small onClick={() => tell('go', { to: cardPath(q.board, q.card) })}>{t.open}</Button>}
            </Row>
          ))}
          {a.active.map((r) => (
            <Row key={r.run} icon="play" tone={r.state === 'running' ? 'ok' : ''} title={r.title} note={<><span className={r.state === 'running' ? 'ok' : ''}>{r.state === 'running' ? t.working : t.queued}</span>, {harness(r.harness)}, {r.here ? t.here : r.machine}, {since(r.at, now)}</>}>
              {write && live && <Sure small label={t.stop} sure={t.stopSure} onYes={() => act('stop', { card: r.card }, t.stopped)} />}
            </Row>
          ))}
          {runs > 0 && (view.awake || view.sleeps) && (
            <div className="awake"><Icon name="sun" size={15} /><span className="fill">{view.awake ? t.awake[os] : t.sleeps}</span><Button small tone="ghost" onClick={() => tell('sleep', { on: view.awake })}>{view.awake ? t.letSleep : t.keepAwake}</Button></div>
          )}
        </Section>
      )}
      {devices && (
        <Section title={t.devices} side={<Side sources={devices.sources} text={t.online(online, devices.nodes.length)} />}>
          <div className="nodes">
            {devices.nodes.slice(0, 8).map((d) => <div key={d.name}><Dot tone={d.online ? 'ok' : 'off'} /><span className="cut">{d.name}</span><span className="n">{d.online === null ? t.unknown : !d.online ? t.off : d.disk === null ? t.on : t.disk(Math.round(d.disk))}</span></div>)}
          </div>
        </Section>
      )}
      {!view.settings.off.includes('exit') && <Exit say={say} />}
      {apps && (
        <Section title={t.apps} side={<Side sources={apps.sources} text={[t.up(apps.up), apps.down && t.downN(apps.down), apps.unknown && t.unknownN(apps.unknown)].filter(Boolean).join(', ')} />}>
          {apps.certs.slice(0, 3).map((c) => {
            const left = Math.floor((c.at - now) / 86_400)
            return <Row key={c.name} icon="alert" tone={left < 0 ? 'dng' : 'wrn'} title={t.cert(c.name)} note={left < 0 ? <span className="dng">{t.expired}</span> : <><span className="wrn">{t.soon}</span>, {t.inTime(t.days(left))}</>}><Button small onClick={() => tell('go', { to: '/apps' })}>{t.open}</Button></Row>
          })}
        </Section>
      )}
    </>
  )
}

/** The sum of a widget, or since when it is old. */
function Side({ sources, text }: { sources: Source[]; text: string }) {
  const at = stale(sources)
  return <>{text}{at !== null && <span className="wrn">, {at ? w().asOf(clock(at)) : w().never}</span>}</>
}

const NONE: Reply = { options: [], words: '' }

/** All that an agent asks at once. One question with offered answers needs a single click. */
export function AskPage({ ask, view, done }: { ask: Ask; view: View; done: (say: string) => void }) {
  const t = w()
  const all: Asked[] = [ask, ...ask.rest]
  const write = mayWrite(view) && view.reach === 'live', own = view.snapshot?.access === 'words'
  const [replies, set] = useState<Reply[]>(() => all.map(() => NONE))
  const { busy, error, run } = useDoing()
  const send = async (answers: Reply[], enough = false) => { if (await run('send', () => call('act', { op: 'answer', args: { card: ask.card, run: ask.run, answers, enough } }))) done(t.answered) }
  const at = (i: number, r: Reply) => set(replies.map((x, j) => (j === i ? r : x)))
  const click = all.length === 1 && !ask.multiple
  const open = replies.filter((r) => !filled(r)).length
  return (
    <form className="inside" onSubmit={(e) => { e.preventDefault(); if (write && open < all.length) void send(replies) }}>
      {all.map((q, i) => (
        <div className="asked" key={i}>
          {i === 0 ? <><h1>{q.question}</h1><div className="n">{harness(ask.harness)}, {ask.title}</div></> : <h2>{q.question}</h2>}
          {q.why && <p>{q.why}</p>}
          {q.options.length > 0 && <div className="options" role="group" aria-label={q.question}>
            {q.options.map((o, j) => (
              <button key={o} type="button" autoFocus={click && j === 0} disabled={!write || !!busy} aria-pressed={click ? undefined : replies[i].options.includes(o)} onClick={() => (click ? send([{ options: [o], words: replies[0].words }]) : at(i, pick(replies[i], o, q.multiple)))}>
                {!click && <span className={q.multiple ? 'tick' : 'tick one'}>{replies[i].options.includes(o) && <Icon name="check" size={15} />}</span>}<span className="fill">{o}</span>{o === q.recommended && <Chip>{t.recommended}</Chip>}
              </button>
            ))}
          </div>}
          {own ? <Line label={q.options.length ? t.orWords : t.yourWords} value={replies[i].words} onChange={(words) => at(i, { ...replies[i], words })} /> : !q.options.length && <p>{t.noWords}</p>}
        </div>
      ))}
      <Trouble text={error && problem(error)} />
      {all.length > 1 && open > 0 && open < all.length && <p>{t.leftOpen(open)}</p>}
      <div className="acts">
        {(!click || own) && <Button tone="primary" type="submit" busy={!!busy} disabled={open === all.length || !write}>{t.send}</Button>}
        {ask.interview && <Button busy={!!busy} disabled={!write} onClick={() => send(replies, true)}>{t.enough}</Button>}
        {!own && <Button tone="ghost" icon="external" onClick={() => tell('go', { to: cardPath(ask.board, ask.card) })}>{t.own}</Button>}
      </div>
    </form>
  )
}

/** Which way the traffic of this computer leaves. Only Tailscale on this computer is asked. */
function Exit({ say }: { say: Say }) {
  const t = w()
  const [x, set] = useState<Exits | null>(null)
  const { busy, run } = useDoing()
  const read = () => call<Exits>('exits').then(set, () => {})
  useEffect(() => {
    void read()
    const again = setInterval(read, 15_000)
    return () => clearInterval(again)
  }, [])
  if (!x || x.state === 'none' || (x.state === 'on' && !x.nodes.length)) return null
  const used = x.nodes.find((n) => n.used)
  const go = (id: string, name: string) => async () => { say(await run('exit', () => call('exit_to', { id })) ? (id ? t.exitVia(name) : t.exitDirect) : t.error.exit_refused); void read() }
  return (
    <Section title={t.exit} side={x.state === 'off' ? t.tailscaleOff : undefined}>
      {x.state === 'on' && (
        <div className="row"><div className="words"><div className="t">{used ? used.name : t.exitNone}</div><div className="n">{used ? (used.online ? t.exitAll : <span className="wrn">{t.exitDown}</span>) : t.exitOwn}</div></div>
          <Menu label={t.exit} value={busy ? t.changing : t.change} items={[{ label: t.exitNone, on: !used, run: go('', '') }, ...x.nodes.filter((n) => n.online || n.used).map((n) => ({ label: n.name, on: n.used, run: go(n.id, n.name) }))]} />
        </div>
      )}
    </Section>
  )
}

export function OpenPage({ view, tree, done }: { view: View; tree: Tree; done: (say: string) => void }) {
  const t = w()
  const [about] = useAbout()
  const { busy, error, run } = useDoing()
  const item = view.snapshot?.today?.items.find((i) => i.key === `card:${tree.card}`)
  const os = about?.os ?? 'linux'
  const name = (list: { id: string; name: string }[] | undefined, own: string) => (list?.find((p) => p.id === own) ?? list?.[0])?.name
  const editor = name(about?.editors, view.settings.editor), terminal = name(about?.terminals, view.settings.terminal)
  const start = (kind: string) => async () => { if (await run(kind, () => call('go_here', { card: tree.card, with: kind }))) done(t.opened) }
  const ways: { key: string; icon: IconName; label: string; note: string; go: () => void; off?: boolean }[] = [
    { key: '↵', icon: 'code', label: editor ?? t.editorPick, note: editor || !about ? t.editor : t.noEditor, go: start('editor'), off: !editor },
    { key: 'T', icon: 'log', label: terminal ?? t.terminalPick, note: terminal || !about ? t.editor : t.noTerminal, go: start('terminal'), off: !terminal },
    { key: 'F', icon: 'side', label: t.files[os], note: t.filesNote, go: start('files') },
  ]
  if (item) ways.push({ key: 'O', icon: 'external', label: t.board, note: t.boardNote, go: () => { tell('go', { to: item.href }); done(t.opened) } })
  return (
    <div className="inside" onKeyDown={(e) => { const way = ways.find((x) => x.key === e.key.toUpperCase()); if (way && !way.off && !e.metaKey && !e.ctrlKey) way.go() }}>
      <h1>{item?.title ?? tree.branch}</h1>
      <div className="where"><div><Icon name="git" size={14} />{tree.branch}</div><div><Icon name="home" size={14} />{tree.dir}</div></div>
      <div className="chips"><Chip>{t.changed(tree.changed)}</Chip><Chip>{tree.workspace}</Chip></div>
      <Trouble text={error && problem(error)} />
      <div className="options">
        {ways.map((x, i) => <button key={x.key} ref={i === 0 ? focus : undefined} type="button" aria-disabled={x.off || !!busy} onClick={() => !x.off && x.go()}><Icon name={x.icon} /><span className="words"><span className="t">{x.label}</span><span className="n">{x.note}</span></span><kbd>{x.key}</kbd></button>)}
      </div>
    </div>
  )
}

/** The first way has the focus, so Enter opens the editor. */
const focus = (el: HTMLButtonElement | null) => { el?.focus() }

