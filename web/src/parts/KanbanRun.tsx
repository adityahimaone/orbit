import { useEffect, useRef, useState, type FormEvent } from 'react'
import { act, send } from '../actions'
import { api, ApiError, reason } from '../api'
import { places, targeted, targetOf } from '../delegate'
import { said, startCard } from '../delegateRun'
import { age } from '../format'
import { t, tx } from '../i18n'
import { reload, useLive } from '../live'
import type { KanbanDetail, KanbanRunEvent, KanbanRunLog, KanbanTargets } from '../types'
import { Button } from '../ui/button'
import { Check } from '../ui/checkbox'
import { TextArea, TextField } from '../ui/form'
import { Confirm, Load } from '../ui/kit'
import { Picker } from '../ui/picker'

const base = '/api/m/kanban'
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

function Output({ run }: { run: Run }) {
  const { events, online, read } = useOutput(run)
  const box = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  useEffect(() => { if (follow.current && box.current) box.current.scrollTop = box.current.scrollHeight }, [events])
  const diff = events.filter((e) => e.kind === 'diff').map((e) => e.text).join('')
  return (
    <>
      {active(run) && !online && <p className="m">{t('kanban.run.away')}</p>}
      <div className="runlog" ref={box} tabIndex={0} role="log" aria-label={t('kanban.run.output')} onScroll={(e) => { const b = e.currentTarget; follow.current = b.scrollHeight - b.scrollTop - b.clientHeight < 40 }}>
        {events.map((e) => e.kind === 'text' ? <span key={e.seq}>{e.text}</span>
          : e.kind === 'tool' ? <span key={e.seq} className="tool">{`\n› ${e.tool}${e.text ? `: ${e.text}` : ''}\n`}</span>
          : e.kind === 'note' ? <span key={e.seq} className="tool">{`\n${tx(`kanban.run.code.${e.code}`, e.code ?? '')}\n`}</span> : null)}
        {!events.some((e) => e.kind === 'text' || e.kind === 'tool') && <span className="tool">{t(active(run) || !read ? 'kanban.run.waiting' : 'kanban.run.silent')}</span>}
      </div>
      {diff && <Diff text={diff} />}
      {!diff && read && !active(run) && run.branch && <p className="m">{t('kanban.run.unchanged')}</p>}
    </>
  )
}

/** The changes on the branch of the card, coloured by line. */
function Diff({ text }: { text: string }) {
  const lines = text.split('\n')
  const mark = (l: string) => (/^(diff |index |\+\+\+|---)/.test(l) ? 'head' : l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : l.startsWith('@@') ? 'tool' : '')
  return (
    <>
      <h4>{t('kanban.run.changes')}</h4>
      <div className="runlog diff" tabIndex={0} role="region" aria-label={t('kanban.run.changes')}>
        {lines.slice(0, 4000).map((l, i) => <span key={i} className={mark(l)}>{`${l}\n`}</span>)}
        {lines.length > 4000 && <span className="tool">{t('kanban.run.longDiff')}</span>}
      </div>
    </>
  )
}

/** What the harness asked, with its own choices and room for another answer. */
function Question({ card, run }: { card: KanbanDetail; run: Run }) {
  const [answer, setAnswer] = useState('')
  const [busy, setBusy] = useState(false)
  const reply = async (words: string) => {
    setBusy(true)
    if (await send(`${base}/cards/${card.id}/answer`, 'POST', { answer: words }, t('kanban.run.answered'))) setAnswer('')
    setBusy(false)
  }
  return (
    <form className="ask" onSubmit={(e) => { e.preventDefault(); if (!busy && answer.trim()) void reply(answer) }}>
      <p className="cardtext"><strong>{run.question!.question}</strong></p>
      <div className="row">{run.question!.options.map((o) => <Button key={o} type="button" className="btn small" disabled={busy} onClick={() => reply(o)}>{o}</Button>)}</div>
      <TextArea label={t('kanban.run.answer')} placeholder={t('kanban.run.answerHint')} value={answer} onChange={setAnswer} rows={2} />
      <div className="row end"><Button type="submit" className="btn" disabled={busy || !answer.trim()}>{t('kanban.run.send')}</Button></div>
    </form>
  )
}

/** Keep the changes, send them back, or throw them away. */
function Review({ card }: { card: KanbanDetail }) {
  const [words, setWords] = useState('')
  const [busy, setBusy] = useState(false)
  const [dropping, setDropping] = useState(false)
  const does = async (what: string, body: unknown, done: string) => {
    setBusy(true)
    if (await send(`${base}/cards/${card.id}/${what}`, 'POST', body, done)) setWords('')
    setBusy(false)
  }
  const branch = card.runs.find((r) => r.branch && !r.approved_at)?.branch
  /** Where it ran before, unless the card says where to. */
  const again = targeted(card) ? targetOf(card) : card.runs[0] && targetOf(card.runs[0])
  const sendBack = async () => {
    setBusy(true)
    if (await send(`${base}/cards/${card.id}/reject`, 'POST', { comment: words }, t('kanban.run.rejected'))) {
      setWords('')
      let after = { waiting: false }
      if (again) await act(async () => { after = await startCard(card.id, again, true) }, () => said(after))
    }
    setBusy(false)
  }
  return (
    <form className="ask" onSubmit={(e) => { e.preventDefault(); if (!busy && words.trim()) void sendBack() }}>
      <p className="m">{branch ? t('kanban.run.reviewBranch', { branch }) : t('kanban.run.reviewPlain')}</p>
      <TextArea label={t('kanban.run.wrong')} placeholder={t('kanban.run.wrongHint')} value={words} onChange={setWords} rows={2} />
      <div className="row end">
        {branch && <Button type="button" className="btn" disabled={busy} onClick={() => setDropping(true)}>{t('kanban.run.discard')}</Button>}
        <Button type="submit" className="btn" disabled={busy || !words.trim()}>{t('kanban.run.reject')}</Button>
        <Button type="button" className="btn" disabled={busy} onClick={() => does('approve', undefined, t('kanban.run.approved'))}>{t('kanban.run.approve')}</Button>
      </div>
      {dropping && <Confirm title={t('kanban.run.discardTitle')} text={t('kanban.run.discardText')} action={t('kanban.run.discard')} onClose={() => setDropping(false)} onYes={() => { setDropping(false); void does('discard', undefined, t('kanban.run.discarded')) }} />}
    </form>
  )
}

function Start({ card }: { card: KanbanDetail }) {
  const q = useLive<KanbanTargets>(`${base}/targets`)
  const last = targeted(card) ? card : card.runs[0]
  const [place, setPlace] = useState(last ? `${last.machine}/${last.workspace}` : '')
  const [harness, setHarness] = useState(last?.harness ?? '')
  const [model, setModel] = useState(last?.model ?? '')
  const [note, setNote] = useState('')
  const [resume, setResume] = useState(card.status === 'review')
  const [busy, setBusy] = useState(false)
  return (
    <Load q={q}>
      {({ machines }) => {
        const all = places(machines)
        if (!all.length) return <p className="m">{t('kanban.run.none')}</p>
        const at = all.find((x) => x.key === place) ?? all.find((x) => x.online) ?? all[0]
        const tool = at.w.harness.includes(harness) ? harness : at.w.harness[0]
        const can = card.runs.some((r) => r.started_at && r.machine === at.id && r.workspace === at.w.id && r.harness === tool)
        const go = async (e: FormEvent) => {
          e.preventDefault()
          setBusy(true)
          // A computer that is away keeps its turn: the run is sent when it connects.
          if (await send(`${base}/cards/${card.id}/run`, 'POST', { machine: at.id, workspace: at.w.id, harness: tool, model: tool === 'dsh' ? '' : model.trim(), note, resume: can && resume, wait: at.id !== 'auto' }, t(at.online ? 'kanban.run.started' : 'kanban.run.held'))) setNote('')
          setBusy(false)
        }
        return (
          <form onSubmit={go}>
            <Picker label={t('kanban.run.where')} value={at.key} onChange={setPlace} options={all.map((x) => [x.key, `${x.name ?? t('kanban.run.any')} · ${x.w.id}${x.online ? '' : ` (${t('kanban.run.offline')})`}`] as const)} />
            {at.w.harness.length > 1 && <Picker label={t('kanban.run.harness')} value={tool} onChange={setHarness} options={at.w.harness.map((h) => [h, h] as const)} />}
            <p className="m">{tx(`kanban.run.permission.${at.w.permission}`, at.w.permission)}</p>
            {tool !== 'dsh' && <TextField label={t('kanban.run.model')} value={model} onChange={setModel} maxLength={60} autoComplete="off" />}
            <TextArea label={t('kanban.run.note')} placeholder={t('kanban.run.noteHint')} value={note} onChange={setNote} rows={2} />
            {can && <div className="row"><Check label={t('kanban.run.resume')} checked={resume} onChange={setResume} /><span>{t('kanban.run.resume')}</span></div>}
            <div className="row end"><Button type="submit" className="btn" disabled={busy || (!at.online && at.id === 'auto')}>{t(at.online || at.id === 'auto' ? 'kanban.run.start' : 'kanban.run.startLater')}</Button></div>
          </form>
        )
      }}
    </Load>
  )
}

/** The runs of a card: start one, watch it, stop it, and decide about what it did. */
export function KanbanRun({ card, readOnly }: { card: KanbanDetail; readOnly: boolean }) {
  const last = card.runs[0]
  // null: nothing was chosen. In review the newest output, with its changes, is what there is to read.
  const [open, setOpen] = useState<string | null>(null)
  const [now] = useState(Date.now)
  const going = card.runs.find(active)
  const shown = going?.id ?? open ?? (card.status === 'review' || card.status === 'waiting_input' ? last?.id : '')
  const startable = !readOnly && !going && card.mode === 'managed' && ['backlog', 'todo', 'review', 'failed'].includes(card.status)
  return (
    <>
      <h3>{t('kanban.run.title')}</h3>
      {card.mode !== 'managed' && <p className="m">{t('kanban.run.managed')}</p>}
      {!!card.runs.length && (
        <ul className="offers list">
          {card.runs.map((r) => (
            <li key={r.id}>
              <div>
                <p>{r.waiting && active(r) ? t('kanban.run.waitingFor') : tx(`kanban.run.state.${r.state}`, r.state)}{!!r.attempt && ` · ${t('kanban.run.attempt', { count: r.attempt })}`}{r.code && r.code !== r.state && ` · ${tx(`kanban.run.code.${r.code}`, reason(r.code, r.code))}`}</p>
                <p className="m">{r.machine} · {r.workspace} · {r.harness} · {age(r.created_at, Math.max(now, r.created_at * 1000))}</p>
                {r.summary && <p className="cardtext">{r.summary}</p>}
                {!!r.denied.length && <p className="m cardtext">{t('kanban.run.denied')}{'\n'}{r.denied.join('\n')}</p>}
              </div>
              {active(r)
                ? <Button type="button" className="btn small" onClick={() => send(`${base}/cards/${card.id}/stop`, 'POST', undefined, t('kanban.run.stopping'))}>{t('kanban.run.stop')}</Button>
                : !going && <Button type="button" className="btn small" aria-expanded={shown === r.id} onClick={() => setOpen(shown === r.id ? '' : r.id)}>{t(shown === r.id ? 'kanban.run.hide' : 'kanban.run.show')}</Button>}
            </li>
          ))}
        </ul>
      )}
      {card.runs.filter((r) => r.id === shown).map((r) => <Output key={r.id} run={r} />)}
      {!readOnly && !going && card.status === 'waiting_input' && last?.question && <Question card={card} run={last} />}
      {!readOnly && !going && card.status === 'review' && card.mode === 'managed' && !!card.runs.length && <Review card={card} />}
      {startable && <Start card={card} />}
    </>
  )
}
