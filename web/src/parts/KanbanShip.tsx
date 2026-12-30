import { useEffect, useMemo, useState } from 'react'
import { act, send } from '../actions'
import { targeted, targetOf } from '../delegate'
import { said, startCard } from '../delegateRun'
import { t } from '../i18n'
import { useLive } from '../live'
import { cutShort, diffFiles, sendBack, type Note } from '../rundiff'
import type { KanbanDetail, KanbanTargets } from '../types'
import { Button } from '../ui/button'
import { Check } from '../ui/checkbox'
import { TextArea, TextField } from '../ui/form'
import { Icon } from '../ui/icons'
import { Confirm } from '../ui/kit'
import { ExtLink } from '../ui/link'

const base = '/api/m/kanban'
const SHOWN = 1500

/** What the reviewer marked on the changes, shared by the diff and the buttons below it. */
export type Marks = { files: string[]; unticked: string[]; notes: Note[]; cut: boolean; omitted: boolean }
export const NO_MARKS: Marks = { files: [], unticked: [], notes: [], cut: false, omitted: false }
export type Reviewing = { marks: Marks; set: (next: (m: Marks) => Marks) => void }

const mark = (l: string) => (/^(index |new file|deleted file|\+\+\+|---)/.test(l) ? 'head' : l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : l.startsWith('@@') ? 'tool' : '')

function NoteForm({ onSave }: { onSave: (note: string) => void }) {
  const [note, setNote] = useState('')
  return (
    <form className="noteform" onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); if (!note.trim()) return; e.currentTarget.parentElement?.querySelector<HTMLElement>('.diffline')?.focus(); onSave(note.trim()) }}>
      <TextField label={t('kanban.ship.note')} value={note} onChange={setNote} maxLength={500} autoFocus autoComplete="off" />
      <Button type="submit" className="btn small" disabled={!note.trim()}>{t('kanban.ship.addNote')}</Button>
    </form>
  )
}

/** The changes on the branch of the card, file by file. While reviewing, files can be left out and lines noted. */
export function Diff({ text, review, noNotes }: { text: string; review?: Reviewing; noNotes?: boolean }) {
  const files = useMemo(() => diffFiles(text), [text])
  const cut = cutShort(text)
  const [open, setOpen] = useState<string | null>(null)
  const [at, setAt] = useState<number | null>(null)
  // A file without its lines was not read, so it starts left out.
  useEffect(() => { review?.set((m) => ({ ...m, cut, omitted: files.some((x) => x.omitted), files: files.map((x) => x.path), unticked: [...new Set([...m.unticked, ...files.filter((x) => x.omitted && !m.files.includes(x.path)).map((x) => x.path)])], notes: noNotes ? [] : m.notes })) }, [text, !review])
  // One file is open from the start.
  const shown = open ?? files[0]?.path
  return (
    <>
      <h4>{t('kanban.run.changes')} <span className="m">{t('kanban.ship.files', { count: files.length })}</span></h4>
      <ul className="difffiles">
        {files.map((f) => {
          const kept = !review?.marks.unticked.includes(f.path)
          return (
            <li key={f.path}>
              <div className="difffile">
                {review && !cut && <Check label={t('kanban.ship.keep', { file: f.path })} checked={kept} onChange={(on) => review.set((m) => ({ ...m, unticked: on ? m.unticked.filter((p) => p !== f.path) : [...m.unticked, f.path] }))} />}
                <Button type="button" className="textlink" aria-expanded={shown === f.path} onClick={() => { setOpen(shown === f.path ? '' : f.path); setAt(null) }}><Icon name={shown === f.path ? 'down' : 'right'} size={14} /><span>{f.path}</span></Button>
                <span className="num added">+{f.added}</span><span className="num removed">−{f.removed}</span>
              </div>
              {f.omitted && <p className="m diffomitted">{t(review && !kept ? 'kanban.ship.omittedOut' : 'kanban.ship.omitted')}</p>}
              {shown === f.path && !f.omitted && (
                <div className="runlog diff" tabIndex={0} role="region" aria-label={f.path}>
                  {f.lines.slice(0, SHOWN).map((l, i) => {
                    const noted = review?.marks.notes.filter((n) => n.path === f.path && n.line === l) ?? []
                    return (
                      <div key={i}>
                        {review && !noNotes && /^[+ -]/.test(l) && !/^(\+\+\+|---)/.test(l)
                          ? <Button type="button" className={`diffline ${mark(l)}`} aria-expanded={at === i} onClick={() => setAt(at === i ? null : i)}>{l || ' '}</Button>
                          : <span className={mark(l)}>{l || ' '}</span>}
                        {noted.map((n, j) => <p key={j} className="noted">{n.note}</p>)}
                        {at === i && review && <NoteForm onSave={(note) => { review.set((m) => ({ ...m, notes: [...m.notes, { path: f.path, line: l, note }] })); setAt(null) }} />}
                      </div>
                    )
                  })}
                  {f.lines.length > SHOWN && <span className="tool">{t('kanban.run.longDiff')}</span>}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {cut && <p className="m">{t('kanban.run.longDiff')}</p>}
    </>
  )
}

/** Whether the workspace of a run lets an approved branch be pushed. */
function usePush(run?: KanbanDetail['runs'][number]) {
  const q = useLive<KanbanTargets>(`${base}/targets`)
  return !!q.data?.machines.find((m) => m.id === run?.machine)?.workspaces.find((w) => w.id === run?.workspace)?.push
}

/** Keep the changes, send them back, or throw them away. */
export function Review({ card, review, onOpinion }: { card: KanbanDetail; review: Reviewing; onOpinion: () => void }) {
  const [words, setWords] = useState('')
  const [message, setMessage] = useState(`orbit: ${card.title}`)
  const [alsoPush, setAlsoPush] = useState(false)
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState<'discard' | 'partial' | null>(null)
  const run = card.runs.find((r) => r.branch && !r.approved_at)
  const branch = run?.branch
  const canPush = usePush(run)
  const { files, unticked, notes, cut, omitted } = review.marks
  const none = !!files.length && unticked.length >= files.length
  const does = async (what: string, body: unknown, done: string) => {
    setBusy(true)
    if (await send(`${base}/cards/${card.id}/${what}`, 'POST', body, done)) setWords('')
    setBusy(false)
  }
  const approve = async () => {
    // Which files stay is only said when some are left out, and only when all were shown.
    const paths = unticked.length || omitted ? files.filter((p) => !unticked.includes(p)) : undefined
    await does('approve', branch ? { message, paths, push: alsoPush && canPush } : {}, t('kanban.run.approved'))
  }
  /** Where it ran before, unless the card says where to. */
  const again = targeted(card) ? targetOf(card) : card.runs[0] && targetOf(card.runs[0])
  const back = sendBack(words, notes)
  const reject = async () => {
    setBusy(true)
    if (await send(`${base}/cards/${card.id}/reject`, 'POST', { comment: back }, t('kanban.run.rejected'))) {
      setWords('')
      review.set(() => NO_MARKS)
      let after = { waiting: false }
      if (again) await act(async () => { after = await startCard(card.id, again, true) }, () => said(after))
    }
    setBusy(false)
  }
  return (
    <form className="ask" onSubmit={(e) => { e.preventDefault(); if (!busy && back) void reject() }}>
      <p className="m">{branch ? t('kanban.run.reviewBranch', { branch }) : t('kanban.run.reviewPlain')}</p>
      {!!notes.length && (
        <ul className="offers list">
          {notes.map((n, i) => (
            <li key={i}><div><p>{n.note}</p><p className="m">{n.path}</p></div><Button type="button" className="btn small" onClick={() => review.set((m) => ({ ...m, notes: m.notes.filter((_, j) => j !== i) }))}>{t('kanban.remove')}</Button></li>
          ))}
        </ul>
      )}
      <TextArea label={t('kanban.run.wrong')} placeholder={t('kanban.run.wrongHint')} value={words} onChange={setWords} rows={2} />
      {branch && <TextArea label={t('kanban.ship.message')} placeholder={t('kanban.ship.message')} value={message} onChange={setMessage} rows={2} />}
      {branch && canPush && <div className="row"><Check label={t('kanban.ship.alsoPush', { branch })} checked={alsoPush} onChange={setAlsoPush} /><span>{t('kanban.ship.alsoPush', { branch })}</span></div>}
      {cut && <p className="m" role="status">{t('kanban.ship.cutNoApprove')}</p>}
      <div className="row end">
        <Button type="button" className="btn" disabled={busy} onClick={onOpinion}>{t('kanban.ship.opinion')}</Button>
        {branch && <Button type="button" className="btn danger" disabled={busy} onClick={() => setAsking('discard')}>{t('kanban.run.discard')}</Button>}
        <Button type="submit" className="btn" disabled={busy || !back}>{t('kanban.run.reject')}</Button>
        <Button type="button" className="primary" disabled={busy || cut || none || (!!branch && !message.trim())} onClick={() => (unticked.length ? setAsking('partial') : void approve())}>{t('kanban.run.approve')}</Button>
      </div>
      {asking === 'discard' && <Confirm title={t('kanban.run.discardTitle')} text={t('kanban.run.discardText')} action={t('kanban.run.discard')} onClose={() => setAsking(null)} onYes={() => { setAsking(null); void does('discard', undefined, t('kanban.run.discarded')) }} />}
      {asking === 'partial' && <Confirm title={t('kanban.ship.partialTitle')} text={t('kanban.ship.partialText', { count: unticked.length })} action={t('kanban.run.approve')} onClose={() => setAsking(null)} onYes={() => { setAsking(null); void approve() }} />}
    </form>
  )
}

/** Opens the work on the computer that did it, and throws it away after a run that went wrong. */
export function OnComputer({ card }: { card: KanbanDetail }) {
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState(false)
  const q = useLive<KanbanTargets>(`${base}/targets`)
  const ran = card.runs.find((r) => r.started_at)
  if (!ran) return null
  const local = q.data?.machines.find((m) => m.id === ran.machine)?.workspaces.find((w) => w.id === ran.workspace)?.local
  // In review the form above has its own button to throw away.
  const back = card.runs.some((r) => r.branch && !r.approved_at) && ['backlog', 'todo', 'failed', 'blocked'].includes(card.status)
  const does = async (what: string, done: string) => {
    setBusy(true)
    await send(`${base}/cards/${card.id}/${what}`, 'POST', undefined, done)
    setBusy(false)
  }
  return (
    <>
      {local && <p className="m">{t('kanban.local.run')}</p>}
      <p className="row">
        <Button type="button" className="btn small" disabled={busy} onClick={() => does('open', t('kanban.local.opened'))}>{t('kanban.local.open')}</Button>
        {back && <Button type="button" className="btn small danger" disabled={busy} onClick={() => setAsking(true)}>{t('kanban.local.rollback')}</Button>}
      </p>
      {asking && <Confirm title={t('kanban.run.discardTitle')} text={t('kanban.run.discardText')} action={t('kanban.run.discard')} onClose={() => setAsking(false)} onYes={() => { setAsking(false); void does('discard', t('kanban.run.discarded')) }} />}
    </>
  )
}

/** After the branch was kept: push it, and open a pull request. */
export function Shipped({ card }: { card: KanbanDetail }) {
  const run = card.runs.find((r) => r.approved_at)
  const canPush = usePush(run)
  const [busy, setBusy] = useState(false)
  if (!run?.branch) return null
  if (run.compare) return <p><ExtLink className="btn" href={run.compare}>{t('kanban.ship.pr')}</ExtLink></p>
  if (run.pushed_at) return <p className="m">{t('kanban.ship.pushed', { branch: run.branch })}</p>
  if (!canPush || card.status !== 'done') return null
  return (
    <p>
      <Button type="button" className="btn" disabled={busy} onClick={async () => { setBusy(true); await send(`${base}/cards/${card.id}/push`, 'POST', undefined, t('kanban.ship.pushed', { branch: run.branch })); setBusy(false) }}>{t('kanban.ship.push', { branch: run.branch })}</Button>
    </p>
  )
}
