import { useState } from 'react'
import { call, tell, useAbout, useDoing } from './api'
import { cardPath, clock, harness, mayWrite, stale, urgentFirst } from './logic'
import { type Say, type Sub, useNow } from './Popover'
import type { Ask, Source, Tree, View } from './types'
import { Button, Chip, Dot, Icon, IconButton, type IconName, Notice, Row, Section, Sure, Trouble } from './ui'
import { problem, since, w } from './words'

const FEW = 4
const quick = (a: Ask) => a.options.length > 0 && a.more === 0

export function HubTab({ view, say, open }: { view: View; say: Say; open: (s: Sub) => void }) {
  const t = w(), now = useNow(), s = view.snapshot!
  const [about] = useAbout()
  const os = about?.os ?? 'linux'
  if (view.settings.off.includes('hub')) return <Notice icon="home" title={t.modOff}><Button onClick={() => tell('window', { page: 'modules' })}>{t.turnOn}</Button></Notice>
  const live = view.reach === 'live', write = mayWrite(view)
  const { needs, problems, devices, apps } = s.hub, a = s.agents
  const act = (op: string, args: object, done: string) => { call<{ queued?: boolean }>('act', { op, args }).then((r) => say(r.queued ? t.kept : done), (e) => say(problem(String(e)))) }
  const more = (n: number, to: string) => n > 0 && <button type="button" className="link" onClick={() => tell('go', { to })}>{t.more(n)}</button>
  const runs = view.link?.runs.length ?? 0
  const online = devices?.nodes.filter((d) => d.online).length ?? 0
  return (
    <>
      <Section title={t.needs} side={more(problems - Math.min(FEW, needs.length), '/')}>
        {needs.length === 0 && <p className="n">{t.noNeeds}</p>}
        {urgentFirst(s).slice(0, FEW).map((n) => (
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
              {quick(q) && write && live ? <Button small tone="primary" onClick={() => open({ ask: q.run })}>{t.answer}</Button> : <Button small onClick={() => tell('go', { to: cardPath(q.board, q.card) })}>{t.open}</Button>}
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

export function AskPage({ ask, write, done }: { ask: Ask; write: boolean; done: (say: string) => void }) {
  const t = w()
  const [picked, pick] = useState<string[]>([])
  const { busy, error, run } = useDoing()
  const send = async (options: string[]) => { if (await run('send', () => call('act', { op: 'answer', args: { card: ask.card, run: ask.run, options } }))) done(t.answered) }
  return (
    <div className="inside">
      <h1>{ask.question}</h1>
      <div className="n">{harness(ask.harness)}, {ask.title}</div>
      {ask.why && <p>{ask.why}</p>}
      <div className="options" role="group" aria-label={ask.question}>
        {ask.options.map((o, i) => (
          <button key={o} type="button" autoFocus={i === 0} disabled={!write || !!busy} aria-pressed={ask.multiple ? picked.includes(o) : undefined} onClick={() => (ask.multiple ? pick(picked.includes(o) ? picked.filter((x) => x !== o) : [...picked, o]) : send([o]))}>
            {ask.multiple && <span className="tick">{picked.includes(o) && <Icon name="check" size={15} />}</span>}<span className="fill">{o}</span>{o === ask.recommended && <Chip>{t.recommended}</Chip>}
          </button>
        ))}
      </div>
      <Trouble text={error && problem(error)} />
      <div className="acts">
        {ask.multiple && <Button tone="primary" busy={!!busy} disabled={!picked.length || !write} onClick={() => send(ask.options.filter((o) => picked.includes(o)))}>{t.send}</Button>}
        <Button tone="ghost" icon="external" onClick={() => tell('go', { to: cardPath(ask.board, ask.card) })}>{t.own}</Button>
      </div>
    </div>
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

