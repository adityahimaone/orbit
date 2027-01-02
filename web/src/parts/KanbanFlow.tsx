import { useState } from 'react'
import { send } from '../actions'
import { targeted, targetOf } from '../delegate'
import { t, tx } from '../i18n'
import { useLive } from '../live'
import type { KanbanDetail, KanbanTargets } from '../types'
import { Button } from '../ui/button'
import { Option } from '../ui/checkbox'
import { TextArea, TextField } from '../ui/form'
import { fitOptions } from './KanbanTarget'

const base = '/api/m/kanban'
const MAX_PARTS = 8
type Part = { title: string; prompt: string; files: string; after: boolean }
const EMPTY: Part = { title: '', prompt: '', files: '', after: false }

/** What the harness is asked to answer with. It is for the harness, so it is not translated. */
export const PLAN_NOTE = `Do not change any file. Split this task into at most ${MAX_PARTS} parts that different assistants can do, touching different files where possible. End with a block:
\`\`\`plan
[{"title":"short name","prompt":"what to do, complete on its own","files":["path"],"after":false}]
\`\`\`
"after" is true when the part needs the one before it.`

/** The parts in the last plan block of an answer. */
export function planOf(text: string): Part[] {
  const block = [...text.matchAll(/```plan[ \t]*\n([\s\S]*?)\n[ \t]*```/g)].at(-1)?.[1]
  try {
    const list: unknown = JSON.parse(block ?? '')
    if (!Array.isArray(list)) return []
    return list.slice(0, MAX_PARTS).map((p: Record<string, unknown>) => ({
      title: String(p?.title ?? '').slice(0, 200), prompt: String(p?.prompt ?? '').slice(0, 8000),
      files: Array.isArray(p?.files) ? p.files.join(', ') : '', after: p?.after === true,
    }))
  } catch { return [] }
}

/** Splits a card into parts, and shows how far they are. */
export function KanbanFlow({ card }: { card: KanbanDetail }) {
  const machines = useLive<KanbanTargets>(`${base}/targets`).data?.machines ?? []
  const plan = planOf(card.runs[0]?.summary ?? '')
  const [list, setList] = useState<Part[] | null>(null)
  const [busy, setBusy] = useState(false)
  const target = targeted(card) ? targetOf(card) : card.runs[0] && targetOf(card.runs[0])
  const w = machines.find((m) => m.id === target?.machine)?.workspaces.find((x) => x.id === target?.workspace)
  const running = card.runs.some((r) => r.state === 'queued' || r.state === 'running')
  const post = async (path: string, body: unknown, done: string) => {
    setBusy(true)
    const ok = await send(`${base}/cards/${card.id}/${path}`, 'POST', body, done)
    setBusy(false)
    return ok
  }

  if (card.flow) {
    return (
      <section className="kstart">
        <h3>{t('kanban.flow.title')}</h3>
        <p className={card.flow.state === 'stuck' ? 'kstate bad' : 'm'}>{tx(`kanban.flow.state.${card.flow.state}`, card.flow.state)}</p>
        <ul className="offers list">
          {card.parts?.map((p) => <li key={p.id}><div><p>{p.title}</p><p className="m">{p.joined ? t('kanban.flow.joined') : t(`kanban.status.${p.status}`)}</p></div></li>)}
        </ul>
        {(card.flow.state === 'going' || card.flow.state === 'stuck') && <div className="row end"><Button type="button" className="btn small danger" disabled={busy} onClick={() => post('flow/stop', undefined, t('kanban.flow.stopped'))}>{t('kanban.flow.stop')}</Button></div>}
      </section>
    )
  }
  if (!w?.flow || !target || card.parent_id || running || !['backlog', 'todo', 'review', 'failed'].includes(card.status)) return null
  if (!list) {
    return (
      <p className="row">
        <Button type="button" className="btn small" onClick={() => setList(plan.length ? plan : [EMPTY, EMPTY])}>{t('kanban.flow.split')}</Button>
        {!plan.length && <Button type="button" className="btn small" disabled={busy} onClick={() => post('run', { ...target, note: PLAN_NOTE, engine: '', wait: false }, t('kanban.flow.proposed'))}>{t('kanban.flow.propose')}</Button>}
      </p>
    )
  }
  const set = (i: number, v: Partial<Part>) => setList(list.map((p, j) => (j === i ? { ...p, ...v } : p)))
  const full = list.filter((p) => p.title.trim() && p.prompt.trim())
  const start = async () => {
    const tasks = full.map((p, i) => ({ title: p.title.trim(), prompt: p.prompt.trim(), files: p.files.split(',').map((f) => f.trim()).filter(Boolean), needs: p.after && i ? [i - 1] : [] }))
    if (await post('flow', { ...target, engine: fitOptions(machines, target, card).engine, tasks }, t('kanban.flow.started'))) setList(null)
  }
  return (
    <form className="kstart" onSubmit={(e) => { e.preventDefault(); if (!busy && full.length) void start() }}>
      <h3>{t('kanban.flow.split')}</h3>
      <p className="m">{t('kanban.flow.note')}</p>
      {list.map((p, i) => (
        <div key={i} className="kpartedit" role="group">
          <TextField label={t('kanban.flow.partTitle', { number: i + 1 })} value={p.title} onChange={(title) => set(i, { title })} maxLength={200} autoComplete="off" />
          <TextArea label={t('kanban.flow.task')} placeholder={t('kanban.flow.taskHint')} value={p.prompt} onChange={(prompt) => set(i, { prompt })} rows={3} />
          <TextField label={t('kanban.flow.files')} value={p.files} onChange={(files) => set(i, { files })} autoComplete="off" />
          <div className="row">
            {i > 0 && <Option label={t('kanban.flow.after')} checked={p.after} onChange={(after) => set(i, { after })} />}
            {list.length > 1 && <Button type="button" className="btn small" onClick={() => setList(list.filter((_, j) => j !== i))}>{t('kanban.remove')}</Button>}
          </div>
        </div>
      ))}
      <div className="row end">
        <Button type="button" className="btn" onClick={() => setList(null)}>{t('common.cancel')}</Button>
        <Button type="button" className="btn" disabled={list.length >= MAX_PARTS} onClick={() => setList([...list, EMPTY])}>{t('kanban.flow.add')}</Button>
        <Button type="submit" className="primary" disabled={busy || !full.length}>{t('kanban.flow.start', { count: full.length })}</Button>
      </div>
    </form>
  )
}
