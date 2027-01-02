import { useEffect, useRef, useState, type FormEvent } from 'react'
import { act, send } from '../actions'
import { api, ApiError, reason } from '../api'
import { fitTarget, harnessInfo, places, targeted, targetOf, type Target } from '../delegate'
import { age, number } from '../format'
import { harnessName } from '../harness'
import { t, tx } from '../i18n'
import { reload, useLive } from '../live'
import { readHere, type Here } from '../localReview'
import { lines, phases, type Line } from '../runlog'
import { short } from '../timeline'
import { modelName } from '../models'
import type { KanbanDetail, KanbanRunEvent, KanbanRunLog, KanbanTargets } from '../types'
import { Button } from '../ui/button'
import { Check } from '../ui/checkbox'
import { TextArea } from '../ui/form'
import { Icon } from '../ui/icons'
import { Load } from '../ui/kit'
import { ExtLink } from '../ui/link'
import { HarnessTag } from './HarnessTag'
import { Clock } from './KanbanClock'
import { Diff, NO_MARKS, type Marks, type Reviewing } from './KanbanDiff'
import { OnComputer, Review, Shipped } from './KanbanShip'
import { SkillPick } from './KanbanExtras'
import { QuestionForm } from './KanbanQuestion'
import { KanbanFlow } from './KanbanFlow'
import { fitOptions, KanbanTarget, keepTarget, lastTarget, WorkOptions } from './KanbanTarget'

const base = '/api/m/kanban'
const base_ = base
type Run = KanbanDetail['runs'][number]
const active = (r: Run) => r.state === 'queued' || r.state === 'running'

/** Reads the output of a run, and waits for more while the run goes on. */
function useOutput(run: Run) {
  const [events, setEvents] = useState<KanbanRunEvent[]>([])
  const [online, setOnline] = useState(true)
  const [read, setRead] = useState(false)
  useEffect(() => {
    let stopped = false, after = 0, was = active(run)
    setEvents([])
    setRead(false)
    void (async () => {
      while (!stopped) {
        try {
          const r = await api<KanbanRunLog>(`${base}/runs/${run.id}/log?after=${after}&wait=1`)
          if (stopped) return
          setOnline(r.online)
          setRead(true)
          if (r.events.length) {
            after = r.events[r.events.length - 1].seq
            setEvents((all) => [...all, ...r.events])
          }
          const now = r.run.state === 'queued' || r.run.state === 'running'
          // The card has moved on: show that without waiting for the next look.
          if (was && !now) void reload()
          was = now
          if (!now && !r.events.length) return
        } catch (e) {
          // Signed out or locked: the gate takes over.
          if (e instanceof ApiError && (e.status === 401 || e.status === 423 || e.status === 404)) return
          await new Promise((r) => setTimeout(r, 3000))
        }
      }
    })()
    return () => { stopped = true }
  }, [run.id])
  return { events, online, read }
}

/** One call stands as it is. More in a row are counted, and opened on demand. */
function Calls({ group }: { group: Extract<Line, { kind: 'tools' }> }) {
  const [open, setOpen] = useState(false)
  const one = (c: { seq: number; tool: string; text: string }) => <p key={c.seq} className="did"><b>{c.tool}</b> {c.text}</p>
  if (group.calls.length === 1) return one(group.calls[0])
  return (
    <div className="calls">
      <Button type="button" className="link" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name={open ? 'down' : 'right'} size={14} />{group.counts.map(([tool, n]) => `${tool} ×${n}`).join(' · ')}</Button>
      {open && <div className="callrows">{group.calls.map(one)}</div>}
    </div>
  )
}

/** Where the time of the run went. */
function Phases({ run, events }: { run: Run; events: KanbanRunEvent[] }) {
  const parts = phases(events, run.created_at, run.started_at, active(run) ? 0 : run.ended_at, Math.floor(Date.now() / 1000))
  if (parts.length < 2) return null
  return (
    <div className="phases">
      <span className="phasebar" aria-hidden="true">{parts.map((p) => <i key={p.id} className={`ph-${p.id}`} style={{ flexGrow: p.seconds }} />)}</span>
      <ul>{parts.map((p) => <li key={p.id} className={`ph-${p.id}`}>{t(`kanban.phase.${p.id}`)} <span className="num">{short(p.seconds)}</span></li>)}</ul>
    </div>
  )
}

function Stats({ run, tools }: { run: Run; tools: number }) {
  const u = run.usage
  return (
    <dl className="runstats">
      {!!run.started_at && <div><dt>{t('kanban.run.took')}</dt><dd><Clock from={run.started_at} to={active(run) ? 0 : run.ended_at} /></dd></div>}
      <div><dt>{t('kanban.run.tools')}</dt><dd className="num">{number(tools)}</dd></div>
      {!!u?.turns && <div><dt>{t('kanban.run.turns')}</dt><dd className="num">{number(u.turns)}</dd></div>}
      {!!(u?.in || u?.out) && <div><dt>{t('kanban.run.tokens')}</dt><dd className="num">{t('kanban.run.inOut', { in: number(u.in), out: number(u.out) })}</dd></div>}
      {!!u?.cost && <div><dt>{t('kanban.run.cost')}</dt><dd className="num">{`$${u.cost.toFixed(2)}`}</dd></div>}
    </dl>
  )
}

/** What the harness waits for a yes on. The whole of it is shown, so that the yes is informed. */
function Asks({ card, events }: { card: string; events: KanbanRunEvent[] }) {
  const [busy, setBusy] = useState(false)
  const done = new Set(events.filter((e) => e.kind === 'answered').map((e) => e.ask))
  const open = events.filter((e) => e.kind === 'ask' && !done.has(e.ask))
  const say = async (ask: string, decision: 'once' | 'run' | 'deny') => {
    setBusy(true)
    await send(`${base}/cards/${card}/${decision === 'deny' ? 'deny' : 'allow'}`, 'POST', { ask, decision }, t(decision === 'deny' ? 'kanban.ask.denied' : 'kanban.ask.allowed'))
    setBusy(false)
  }
  return (
    <>
      {open.map((e) => (e.tool === 'Herdr' ? (
        // Orbit can not answer this one: it is a dialog of the terminal itself.
        <section key={e.seq} className="runask" role="alert">
          <p><Icon name="alert" size={16} /><strong>{t('kanban.ask.inHerdr')}</strong></p>
          <pre className="runlog" tabIndex={0}>{e.text}</pre>
        </section>
      ) : (
        <section key={e.seq} className="runask" role="alert">
          <p><Icon name="alert" size={16} /><strong>{t('kanban.ask.title', { tool: e.tool ?? '' })}</strong></p>
          <pre className="runlog" tabIndex={0}>{e.text}</pre>
          <div className="row end">
            <Button type="button" className="btn" disabled={busy} onClick={() => say(e.ask!, 'deny')}>{t('kanban.ask.deny')}</Button>
            <Button type="button" className="btn" disabled={busy} onClick={() => say(e.ask!, 'run')}>{t('kanban.ask.forRun')}</Button>
            <Button type="button" className="primary" disabled={busy} onClick={() => say(e.ask!, 'once')}>{t('kanban.ask.once')}</Button>
          </div>
        </section>
      )))}
    </>
  )
}

/** What the workspace's own commands said after the harness. */
function Checks({ events }: { events: KanbanRunEvent[] }) {
  const checks = events.filter((e) => e.kind === 'check')
  if (!checks.length) return null
  return (
    <>
      <h4>{t('kanban.run.checks')}</h4>
      <ul className="runchecks">
        {checks.map((c) => (
          <li key={c.seq} className={c.ok ? 'ok' : 'bad'}>
            <p><Icon name={c.ok ? 'okay' : 'fail'} size={15} /><code>{c.tool}</code><span>{t(c.ok ? 'kanban.run.passed' : 'kanban.run.didNotPass')}</span></p>
            {!c.ok && c.text && <pre className="runlog" tabIndex={0}>{c.text}</pre>}
          </li>
        ))}
      </ul>
    </>
  )
}

const stepIcon = { completed: 'check', in_progress: 'sync', pending: 'right' } as const

export type RunView = 'overview' | 'history' | 'changes' | 'checks' | 'artifacts' | 'workspace' | 'all'

/** Where the run worked and what it left behind. */
function Workspace({ run: r, branch, base }: { run: Run; branch?: string; base?: string }) {
  const q = useLive<KanbanTargets>(`${base_}/targets`)
  const m = q.data?.machines.find((x) => x.id === r.machine)
  const w = m?.workspaces.find((x) => x.id === r.workspace)
  const rows: [string, string | undefined][] = [
    [t('kanban.place.machine'), m?.name ?? r.machine],
    [t('kanban.place.folder'), r.workspace],
    [t('kanban.place.branch'), r.branch || branch],
    [t('kanban.place.base'), base?.slice(0, 12)],
    [t('kanban.place.permission'), tx(`link.permissions.${w?.permission}`, w?.permission ?? '')],
    [t('kanban.place.code'), w ? t(w.local ? 'kanban.place.local' : 'kanban.place.shown') : undefined],
  ]
  return (
    <>
      <dl className="place">{rows.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd className="mono">{v}</dd></div>)}</dl>
      <p className="m">{t('kanban.place.kept')}</p>
    </>
  )
}

/** What a run made that can be opened: the pull request, the branch and the files of the card. */
function Artifacts({ card, run: r }: { card: KanbanDetail; run: Run }) {
  const none = !r.compare && !r.branch && !card.files.length
  return none ? <p className="m">{t('kanban.artifacts.none')}</p> : (
    <ul className="offers list">
      {r.compare && <li><div><p>{t('kanban.artifacts.pr')}</p><p className="m">{r.compare}</p></div><ExtLink className="btn small" href={r.compare}>{t('kanban.ship.pr')}</ExtLink></li>}
      {r.branch && <li><div><p>{t('kanban.artifacts.branch')}</p><p className="m mono">{r.branch}</p></div></li>}
      {card.files.map((f) => <li key={f.id}><div><p>{f.name}</p><p className="m">{t('kanban.artifacts.attached')}</p></div></li>)}
    </ul>
  )
}

function Output({ card, run, review, view }: { card: KanbanDetail; run: Run; review?: Reviewing; view: RunView }) {
  const { events, online, read } = useOutput(run)
  const box = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  useEffect(() => { if (follow.current && box.current) box.current.scrollTop = box.current.scrollHeight }, [events])
  // An office folder sends Orbit file names and counts. The lines are read from the computer itself.
  const [here, setHere] = useState<Here | null>(null)
  const diff = here?.diff || events.filter((e) => e.kind === 'diff').map((e) => e.text).join('')
  const steps = events.filter((e) => e.kind === 'plan').at(-1)?.steps
  const log = lines(events)
  const started = events.find((e) => e.kind === 'started' && e.text)
  const failed = events.filter((e) => e.kind === 'check' && !e.ok).length
  return (
    <>
      <div hidden={view !== 'overview'}>
        {!!steps?.length && (
          <>
            <h3>{t('kanban.run.plan')}</h3>
            <ol className="runplan">
              {steps.map((s, i) => (
                <li key={i} className={s.state}>
                  <Icon name={stepIcon[s.state as keyof typeof stepIcon] ?? 'right'} size={14} />
                  <span className="sr">{tx(`kanban.run.step.${s.state}`, s.state)}</span>
                  <span>{s.text}</span>
                </li>
              ))}
            </ol>
          </>
        )}
      </div>
      <div className="kview" hidden={view !== 'history' && view !== 'all'}>
        {active(run) && !online && <p className="m">{t('kanban.run.away')}</p>}
        {run.state === 'running' && <Asks card={card.id} events={events} />}
        <Stats run={run} tools={events.filter((e) => e.kind === 'tool').length} />
        <Phases run={run} events={events} />
        <div className="runlog timeline" ref={box} tabIndex={0} role="log" aria-label={t('kanban.run.output')} onScroll={(e) => { const b = e.currentTarget; follow.current = b.scrollHeight - b.scrollTop - b.clientHeight < 40 }}>
          {log.map((l) => l.kind === 'said' ? <p key={l.seq} className="said">{l.text.trim()}</p>
            : l.kind === 'tools' ? <Calls key={l.seq} group={l} />
            : <p key={l.seq} className="tool">{tx(`kanban.run.code.${l.code}`, l.code)}</p>)}
          {!log.length && <p className="tool">{t(active(run) || !read ? 'kanban.run.waiting' : 'kanban.run.silent')}</p>}
        </div>
      </div>
      <div className="kview" hidden={view !== 'checks'}>
        <Checks events={events} />
        {!events.some((e) => e.kind === 'check') && <p className="m">{t('kanban.run.noChecks')}</p>}
      </div>
      <div className="kview" hidden={view !== 'changes' && view !== 'all'}>
        {!active(run) && <FromComputer card={card.id} run={run} here={here} onRead={setHere} />}
        {diff && <Diff text={diff} review={review} noNotes={!!here} failed={failed} />}
        {!diff && <p className="m">{t(read && !active(run) && run.branch ? 'kanban.run.unchanged' : 'kanban.run.noChanges')}</p>}
      </div>
      {view === 'artifacts' && <Artifacts card={card} run={run} />}
      {view === 'workspace' && <Workspace run={run} branch={started?.text} base={started?.base} />}
    </>
  )
}

function FromComputer({ card, run, here, onRead }: { card: string; run: Run; here: Here | null; onRead: (h: Here) => void }) {
  const q = useLive<KanbanTargets>(`${base}/targets`)
  const [busy, setBusy] = useState(false)
  const [away, setAway] = useState(false)
  const [log, setLog] = useState(false)
  if (!q.data?.machines.find((m) => m.id === run.machine)?.workspaces.find((w) => w.id === run.workspace)?.local) return null
  const read = async () => {
    setBusy(true)
    setAway(false)
    await act(async () => {
      const at = await api<{ port: number; ticket: string }>(`${base}/cards/${card}/peek`, 'POST')
      try {
        onRead(await readHere(at.port, at.ticket))
      } catch {
        setAway(true)
      }
    })
    setBusy(false)
  }
  return (
    <>
      <p className="row"><Button type="button" className="btn small" disabled={busy} onClick={read}>{t(here ? 'kanban.local.again' : 'kanban.local.read')}</Button></p>
      {away && <p className="m">{t('kanban.local.away')}</p>}
      {here?.log && <Button type="button" className="btn small" aria-expanded={log} onClick={() => setLog(!log)}><Icon name={log ? 'down' : 'right'} size={14} />{t('kanban.local.log')}</Button>}
      {log && <pre className="runlog" tabIndex={0}>{here?.log}</pre>}
    </>
  )
}

function Start({ card, opinion }: { card: KanbanDetail; opinion: boolean }) {
  const q = useLive<KanbanTargets>(`${base}/targets`)
  const last = targeted(card) ? card : card.runs[0]
  const [chosen, setChosen] = useState<Target>(() => (last ? targetOf(last) : lastTarget()))
  const [note, setNote] = useState(opinion ? t('kanban.ship.opinionNote') : '')
  const [skills, setSkills] = useState(card.skills)
  // A place that was used before only has to be read, not filled in again.
  const [changing, setChanging] = useState(false)
  const [resume, setResume] = useState(card.status === 'review' && !opinion)
  const [busy, setBusy] = useState(false)
  const [work, setWork] = useState({ engine: card.engine, branch: card.branch, fallback: card.fallback })
  return (
    <Load q={q}>
      {({ machines }) => {
        const target = fitTarget(machines, chosen)
        if (!target.machine) return <p className="m">{t('kanban.run.none')}</p>
        const auto = target.machine === 'auto'
        const online = places(machines).find((x) => x.id === target.machine && x.w.id === target.workspace)!.online
        const can = card.runs.some((r) => r.started_at && r.machine === target.machine && r.workspace === target.workspace && r.harness === target.harness)
        const go = async (e: FormEvent) => {
          e.preventDefault()
          setBusy(true)
          keepTarget(target)
          const how = fitOptions(machines, target, work)
          // The fallback is the card's, so that it is there for a retry too.
          if (how.fallback !== card.fallback && !(await send(`${base}/cards/${card.id}`, 'PATCH', { fallback: how.fallback, version: card.version }))) return setBusy(false)
          // A computer that is away keeps its turn: the run is sent when it connects.
          if (await send(`${base}/cards/${card.id}/run`, 'POST', { ...target, engine: how.engine, branch: how.branch, note, skills, resume: can && resume, wait: !auto }, t(online ? 'kanban.run.started' : 'kanban.run.held'))) setNote('')
          setBusy(false)
        }
        return (
          <form className="kstart" onSubmit={go}>
            <h3>{t(card.runs.length ? 'kanban.run.again' : 'kanban.run.ready')}</h3>
            {changing || !chosen.machine ? <KanbanTarget value={target} onChange={(v) => { setChanging(true); setChosen(v) }} /> : (
              <div className="kplace">
                <HarnessTag id={target.harness} />
                <span className="m mono">{[auto ? t('kanban.run.any') : machines.find((m) => m.id === target.machine)?.name, target.workspace, target.model && modelName(target.harness, target.model, harnessInfo(machines, target.machine, target.harness)?.models), target.effort && tx(`kanban.effort.${target.effort}`, target.effort), !online && t('kanban.run.offline')].filter(Boolean).join(' › ')}</span>
                <Button type="button" className="btn small" onClick={() => setChanging(true)}>{t('kanban.run.change')}</Button>
              </div>
            )}
            <WorkOptions at={target} value={work} onChange={(v) => setWork((w) => ({ ...w, ...v }))} />
            {!(can && resume) && <SkillPick value={skills} onChange={setSkills} />}
            <TextArea label={t('kanban.run.note')} placeholder={t('kanban.run.noteHint')} value={note} onChange={setNote} rows={2} />
            {can && <div className="row"><Check label={t('kanban.run.resume')} checked={resume} onChange={setResume} /><span>{t('kanban.run.resume')}</span></div>}
            <div className="row end"><Button type="submit" className="primary" disabled={busy || (!online && auto)}>{t(online || auto ? 'kanban.run.start' : 'kanban.run.startLater')}</Button></div>
          </form>
        )
      }}
    </Load>
  )
}

/** How a run stands, in words, with the shape that goes with it. */
const stateIcon = { queued: 'clock', running: 'sync', done: 'okay', failed: 'fail', stopped: 'x' } as const
const stateWords = (r: Run) => (r.waiting && active(r) ? t('kanban.run.waitingFor') : tx(`kanban.run.state.${r.state}`, r.state))
const why = (r: Run) => (r.code && r.code !== r.state ? tx(`kanban.run.code.${r.code}`, reason(r.code, r.code)) : '')
const State = ({ run: r }: { run: Run }) => <span className={`krunstate ${r.state}`}><Icon name={stateIcon[r.state as keyof typeof stateIcon] ?? 'clock'} size={14} />{stateWords(r)}{!!r.attempt && ` · ${t('kanban.run.attempt', { count: r.attempt })}`}</span>
const place = (r: Run) => [r.machine, r.workspace, r.model && modelName(r.harness, r.model), r.effort && tx(`kanban.effort.${r.effort}`, r.effort)].filter(Boolean).join(' › ')

/** The runs of a card: what is asked of the owner first, then the newest run, then the earlier ones. */
export function KanbanRun({ card, readOnly, edit, view }: { card: KanbanDetail; readOnly: boolean; edit: () => void; view: RunView }) {
  const last = card.runs[0]
  const [older, setOlder] = useState(false)
  /** An earlier run whose output is read. */
  const [open, setOpen] = useState('')
  const [marks, setMarks] = useState<Marks>(NO_MARKS)
  const [opinion, setOpinion] = useState(0)
  const [now] = useState(Date.now)
  const review = { marks, set: setMarks }
  const going = card.runs.find(active)
  const managed = card.mode === 'managed'
  const reviewing = !readOnly && !going && card.status === 'review' && managed && !!last
  const startable = !readOnly && !going && managed && ['backlog', 'todo', 'review', 'failed'].includes(card.status)
  const asked = !readOnly && !going && card.status === 'waiting_input' ? last?.question : null
  const when = (r: Run) => age(r.created_at, Math.max(now, r.created_at * 1000))
  const start = startable && <Start key={opinion} card={card} opinion={opinion > 0} />
  const history = view === 'history', changes = view === 'changes'
  return (
    <>
      <div className="kview" hidden={!history}>
        {!managed && <div className="kplace"><p className="m">{t('kanban.run.managed')}</p>{!readOnly && <Button type="button" className="btn small" onClick={edit}>{t('kanban.run.hand')}</Button>}</div>}
        {asked && <section className="kcall"><h3>{t('kanban.ask.questionTitle')}</h3><QuestionForm key={last.id} card={card.id} question={asked} interview={card.interview} /></section>}
        {card.status !== 'review' && start}
        {!readOnly && managed && <KanbanFlow card={card} />}
      </div>
      {!last && view !== 'history' && view !== 'overview' && <p className="m">{t('kanban.run.noRun')}</p>}
      {last && (
        <section className="krun">
          {view !== 'overview' && (
            <>
              <header>
                <State run={last} />
                <span className="m">{when(last)}</span>
                {active(last) && !readOnly && <Button type="button" className="btn small" onClick={() => send(`${base}/cards/${card.id}/stop`, 'POST', undefined, t('kanban.run.stopping'))}>{t('kanban.run.stop')}</Button>}
              </header>
              <p className="kwith"><HarnessTag id={last.harness} /><span className="m mono">{place(last)}</span></p>
              {why(last) && <p className="kstate bad">{why(last)}</p>}
              {history && last.summary && <p className="cardtext">{last.summary}</p>}
              {history && !!last.denied.length && <p className="m cardtext">{t('kanban.run.denied')}{'\n'}{last.denied.join('\n')}</p>}
            </>
          )}
          <Output key={last.id} card={card} run={last} review={reviewing ? review : undefined} view={view} />
        </section>
      )}
      <div className="kview" hidden={!changes}>
        {reviewing && <Review card={card} review={review} onOpinion={() => setOpinion((n) => n + 1)} />}
        {!readOnly && !going && <Shipped card={card} />}
        {card.status === 'review' && start}
      </div>
      <div className="kview" hidden={view !== 'workspace'}>{!readOnly && !going && <OnComputer card={card} />}</div>
      {history && card.runs.length > 1 && (
        <section>
          <Button type="button" className="btn small" aria-expanded={older} onClick={() => setOlder(!older)}><Icon name={older ? 'down' : 'right'} size={14} />{t('kanban.run.earlier', { count: card.runs.length - 1 })}</Button>
          {older && (
            <ul className="offers list">
              {card.runs.slice(1).map((r) => (
                <li key={r.id}>
                  <div>
                    <p><State run={r} />{why(r) && ` · ${why(r)}`}</p>
                    <p className="m">{`${harnessName(r.harness)} · ${place(r)} · ${when(r)}`}</p>
                    {r.summary && <p className="cardtext">{r.summary}</p>}
                    {open === r.id && <Output card={card} run={r} view="all" />}
                  </div>
                  <Button type="button" className="btn small" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? '' : r.id)}>{t(open === r.id ? 'kanban.run.hide' : 'kanban.run.show')}</Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  )
}
