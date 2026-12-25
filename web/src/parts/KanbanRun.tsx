import { useEffect, useRef, useState, type FormEvent } from 'react'
import { send } from '../actions'
import { api, ApiError, reason } from '../api'
import { age } from '../format'
import { t, tx } from '../i18n'
import { reload, useLive } from '../live'
import type { KanbanDetail, KanbanRunEvent, KanbanRunLog, KanbanTargets } from '../types'
import { Button } from '../ui/button'
import { Check } from '../ui/checkbox'
import { TextArea, TextField } from '../ui/form'
import { Load } from '../ui/kit'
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
  return (
    <>
      {active(run) && !online && <p className="m">{t('kanban.run.away')}</p>}
      <div className="runlog" ref={box} tabIndex={0} role="log" aria-label={t('kanban.run.output')} onScroll={(e) => { const b = e.currentTarget; follow.current = b.scrollHeight - b.scrollTop - b.clientHeight < 40 }}>
        {events.map((e) => e.kind === 'text' ? <span key={e.seq}>{e.text}</span>
          : e.kind === 'tool' ? <span key={e.seq} className="tool">{`\n› ${e.tool}${e.text ? `: ${e.text}` : ''}\n`}</span>
          : e.kind === 'note' ? <span key={e.seq} className="tool">{`\n${tx(`kanban.run.code.${e.code}`, e.code ?? '')}\n`}</span> : null)}
        {!events.some((e) => e.kind === 'text' || e.kind === 'tool') && <span className="tool">{t(active(run) || !read ? 'kanban.run.waiting' : 'kanban.run.silent')}</span>}
      </div>
    </>
  )
}

function Start({ card }: { card: KanbanDetail }) {
  const q = useLive<KanbanTargets>(`${base}/targets`)
  const last = card.runs[0]
  const [place, setPlace] = useState(last ? `${last.machine}/${last.workspace}` : '')
  const [harness, setHarness] = useState(last?.harness ?? '')
  const [model, setModel] = useState(last?.model ?? '')
  const [note, setNote] = useState('')
  const [resume, setResume] = useState(card.status === 'review')
  const [busy, setBusy] = useState(false)
  return (
    <Load q={q}>
      {({ machines }) => {
        const all = machines.flatMap((m) => m.workspaces.map((w) => ({ key: `${m.id}/${w.id}`, m, w })))
        if (!all.length) return <p className="m">{t('kanban.run.none')}</p>
        const at = all.find((x) => x.key === place) ?? all.find((x) => x.m.online) ?? all[0]
        const tool = at.w.harness.includes(harness) ? harness : at.w.harness[0]
        const can = card.runs.some((r) => r.started_at && r.machine === at.m.id && r.workspace === at.w.id && r.harness === tool)
        const go = async (e: FormEvent) => {
          e.preventDefault()
          setBusy(true)
          if (await send(`${base}/cards/${card.id}/run`, 'POST', { machine: at.m.id, workspace: at.w.id, harness: tool, model: model.trim(), note, resume: can && resume }, t('kanban.run.started'))) setNote('')
          setBusy(false)
        }
        return (
          <form onSubmit={go}>
            <Picker label={t('kanban.run.where')} value={at.key} onChange={setPlace} options={all.map((x) => [x.key, `${x.m.name} · ${x.w.id}${x.m.online ? '' : ` (${t('kanban.run.offline')})`}`] as const)} />
            {at.w.harness.length > 1 && <Picker label={t('kanban.run.harness')} value={tool} onChange={setHarness} options={at.w.harness.map((h) => [h, h] as const)} />}
            <p className="m">{tx(`kanban.run.permission.${at.w.permission}`, at.w.permission)}</p>
            <TextField label={t('kanban.run.model')} value={model} onChange={setModel} maxLength={60} autoComplete="off" />
            <TextArea label={t('kanban.run.note')} placeholder={t('kanban.run.noteHint')} value={note} onChange={setNote} rows={2} />
            {can && <div className="row"><Check label={t('kanban.run.resume')} checked={resume} onChange={setResume} /><span>{t('kanban.run.resume')}</span></div>}
            <div className="row end"><Button type="submit" className="btn" disabled={busy || !at.m.online}>{t('kanban.run.start')}</Button></div>
          </form>
        )
      }}
    </Load>
  )
}

/** The runs of a card: start one, watch it, stop it. */
export function KanbanRun({ card, readOnly }: { card: KanbanDetail; readOnly: boolean }) {
  const [open, setOpen] = useState('')
  const [now] = useState(Date.now)
  const going = card.runs.find(active)
  const shown = going?.id ?? open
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
                <p>{tx(`kanban.run.state.${r.state}`, r.state)}{r.code && r.code !== r.state && ` · ${tx(`kanban.run.code.${r.code}`, reason(r.code, r.code))}`}</p>
                <p className="m">{r.machine} · {r.workspace} · {r.harness} · {age(r.created_at, Math.max(now, r.created_at * 1000))}</p>
                {r.summary && <p className="cardtext">{r.summary}</p>}
                {!!r.denied.length && <p className="m cardtext">{t('kanban.run.denied')}{'\n'}{r.denied.join('\n')}</p>}
              </div>
              {active(r)
                ? <Button type="button" className="btn small" onClick={() => send(`${base}/cards/${card.id}/stop`, 'POST', undefined, t('kanban.run.stopping'))}>{t('kanban.run.stop')}</Button>
                : !going && <Button type="button" className="btn small" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? '' : r.id)}>{t(open === r.id ? 'kanban.run.hide' : 'kanban.run.show')}</Button>}
            </li>
          ))}
        </ul>
      )}
      {card.runs.filter((r) => r.id === shown).map((r) => <Output key={r.id} run={r} />)}
      {startable && <Start card={card} />}
    </>
  )
}
