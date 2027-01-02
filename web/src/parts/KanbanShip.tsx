import { useState } from 'react'
import { act, send } from '../actions'
import { targeted, targetOf } from '../delegate'
import { said, startCard } from '../delegateRun'
import { t } from '../i18n'
import { useLive } from '../live'
import { picked, REASONS, sendBack, type Reason } from '../rundiff'
import type { KanbanDetail, KanbanTargets } from '../types'
import { Button } from '../ui/button'
import { Check, Option } from '../ui/checkbox'
import { TextArea, TextField } from '../ui/form'
import { Confirm } from '../ui/kit'
import { ExtLink } from '../ui/link'
import { NO_MARKS, type Reviewing } from './KanbanDiff'

const base = '/api/m/kanban'

/** What link.json of the computer lets happen to the branches of a workspace. */
function useAllowed(run?: KanbanDetail['runs'][number]) {
  const q = useLive<KanbanTargets>(`${base}/targets`)
  return q.data?.machines.find((m) => m.id === run?.machine)?.workspaces.find((w) => w.id === run?.workspace)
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
  const canPush = !!useAllowed(run)?.push
  const { files, unticked, notes, cut, omitted, ranges, dropped } = review.marks
  const [reasons, setReasons] = useState<Reason[]>([])
  const kept = picked(files, unticked, ranges, dropped)
  const none = !!files.length && !kept.paths.length
  const does = async (what: string, body: unknown, done: string) => {
    setBusy(true)
    if (await send(`${base}/cards/${card.id}/${what}`, 'POST', body, done)) setWords('')
    setBusy(false)
  }
  const approve = async () => {
    // Which files stay is only said when some are left out, and only when all were shown.
    const paths = kept.paths.length < files.length || omitted ? kept.paths : undefined
    await does('approve', branch ? { message, paths, hunks: kept.hunks.length ? kept.hunks : undefined, push: alsoPush && canPush } : {}, t('kanban.run.approved'))
  }
  /** Where it ran before, unless the card says where to. */
  const again = targeted(card) ? targetOf(card) : card.runs[0] && targetOf(card.runs[0])
  const back = sendBack(words, notes, reasons)
  const reject = async () => {
    setBusy(true)
    if (await send(`${base}/cards/${card.id}/reject`, 'POST', { comment: back }, t('kanban.run.rejected'))) {
      setWords('')
      setReasons([])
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
      <div className="reasons" role="group" aria-label={t('kanban.diff.why')}>
        <p className="m">{t('kanban.diff.why')}</p>
        {(Object.keys(REASONS) as Reason[]).map((r) => <Option key={r} label={t(`kanban.diff.reason.${r}`)} checked={reasons.includes(r)} onChange={(on) => setReasons((all) => (on ? [...all, r] : all.filter((x) => x !== r)))} />)}
      </div>
      <TextArea label={t('kanban.run.wrong')} placeholder={t('kanban.run.wrongHint')} value={words} onChange={setWords} rows={2} />
      {branch && <TextArea label={t('kanban.ship.message')} placeholder={t('kanban.ship.message')} value={message} onChange={setMessage} rows={2} />}
      {branch && canPush && <div className="row"><Check label={t('kanban.ship.alsoPush', { branch })} checked={alsoPush} onChange={setAlsoPush} /><span>{t('kanban.ship.alsoPush', { branch })}</span></div>}
      {cut && <p className="m" role="status">{t('kanban.ship.cutNoApprove')}</p>}
      <div className="row end">
        <Button type="button" className="btn" disabled={busy} onClick={onOpinion}>{t('kanban.ship.opinion')}</Button>
        {branch && <Button type="button" className="btn danger" disabled={busy} onClick={() => setAsking('discard')}>{t('kanban.run.discard')}</Button>}
        <Button type="submit" className="btn" disabled={busy || !back}>{t('kanban.run.reject')}</Button>
        <Button type="button" className="primary" disabled={busy || cut || none || (!!branch && !message.trim())} onClick={() => (kept.left ? setAsking('partial') : void approve())}>{t('kanban.run.approve')}</Button>
      </div>
      {asking === 'discard' && <Confirm title={t('kanban.run.discardTitle')} text={t('kanban.run.discardText')} action={t('kanban.run.discard')} onClose={() => setAsking(null)} onYes={() => { setAsking(null); void does('discard', undefined, t('kanban.run.discarded')) }} />}
      {asking === 'partial' && <Confirm title={t('kanban.ship.partialTitle')} text={t('kanban.ship.partialText', { count: kept.left })} action={t('kanban.run.approve')} onClose={() => setAsking(null)} onYes={() => { setAsking(null); void approve() }} />}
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
  const at = q.data?.machines.find((m) => m.id === ran.machine)?.workspaces.find((w) => w.id === ran.workspace)
  const local = at?.local
  const again = at?.flow && card.runs.some((r) => !r.approved_at && r.started_at) && ['review', 'todo', 'failed'].includes(card.status)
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
        {again && <Button type="button" className="btn small" disabled={busy} onClick={() => does('recheck', t('kanban.run.started'))}>{t('kanban.work.recheck')}</Button>}
        {back && <Button type="button" className="btn small danger" disabled={busy} onClick={() => setAsking(true)}>{t('kanban.local.rollback')}</Button>}
      </p>
      {asking && <Confirm title={t('kanban.run.discardTitle')} text={t('kanban.run.discardText')} action={t('kanban.run.discard')} onClose={() => setAsking(false)} onYes={() => { setAsking(false); void does('discard', t('kanban.run.discarded')) }} />}
    </>
  )
}

/** After the branch was kept: merge it, apply it, or push it and open a pull request. */
export function Shipped({ card }: { card: KanbanDetail }) {
  const run = card.runs.find((r) => r.approved_at)
  const allowed = useAllowed(run)
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState<'merge' | 'apply' | null>(null)
  const [into, setInto] = useState('')
  if (!run?.branch) return null
  const landed = run.progress.merged || run.progress.applied
  const open = card.status === 'done'
  const does = async (what: string, done: string) => {
    setBusy(true)
    await send(`${base}/cards/${card.id}/${what}`, 'POST', what === 'merge' && into.trim() ? { into: into.trim() } : undefined, done)
    setBusy(false)
  }
  return (
    <>
      {!!run.progress.merged && <p className="kstate ok">{t('kanban.ship.merged', { branch: run.branch })}</p>}
      {!!run.progress.applied && <p className="kstate ok">{t('kanban.ship.applied', { branch: run.branch })}</p>}
      {!!run.pushed_at && <p className="m">{t('kanban.ship.pushed', { branch: run.branch })}</p>}
      {open && !landed && allowed?.merge && allowed.flow && <TextField label={t('kanban.ship.into')} placeholder={t('kanban.ship.intoHint')} value={into} onChange={setInto} maxLength={200} autoComplete="off" />}
      {open && !landed && allowed?.settle && run.progress.conflict !== undefined && <>
        <p className="kstate bad">{t('kanban.ship.conflict', { into: run.progress.conflict || t('kanban.ship.folderBranch') })}</p>
        <p className="row"><Button type="button" className="btn" disabled={busy} onClick={() => does('settle', t('kanban.ship.settling'))}>{t('kanban.ship.settle')}</Button></p>
      </>}
      <p className="row">
        {open && !landed && allowed?.merge && <Button type="button" className="primary" disabled={busy} onClick={() => setAsking('merge')}>{t('kanban.ship.merge')}</Button>}
        {open && !landed && allowed?.merge && <Button type="button" className="btn" disabled={busy} onClick={() => setAsking('apply')}>{t('kanban.ship.apply')}</Button>}
        {run.compare ? <ExtLink className="btn" href={run.compare}>{t('kanban.ship.pr')}</ExtLink>
          : open && allowed?.push && <Button type="button" className="btn" disabled={busy} onClick={() => does('pr', t('kanban.ship.pushed', { branch: run.branch }))}>{t('kanban.ship.pr')}</Button>}
      </p>
      {open && !landed && allowed && !allowed.merge && <p className="m">{t('kanban.ship.mergeOff')}</p>}
      {asking && <Confirm title={t(`kanban.ship.${asking}Title`)} text={asking === 'merge' && into.trim() ? t('kanban.ship.mergeIntoText', { branch: run.branch, into: into.trim() }) : t(`kanban.ship.${asking}Text`, { branch: run.branch })} action={t(`kanban.ship.${asking}`)} onClose={() => setAsking(null)} onYes={() => { setAsking(null); void does(asking, t(asking === 'merge' ? 'kanban.ship.mergeDone' : 'kanban.ship.applyDone')) }} />}
    </>
  )
}
