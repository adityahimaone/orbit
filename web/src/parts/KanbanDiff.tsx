import { useEffect, useMemo, useState } from 'react'
import { t, tx } from '../i18n'
import { bared, cutShort, diffFiles, folded, hunksOf, pairs, risks, tokens, type FileDiff, type Hunk, type Note, type Row } from '../rundiff'
import { Button } from '../ui/button'
import { Check } from '../ui/checkbox'
import { TextField } from '../ui/form'
import { Icon } from '../ui/icons'

/** Rows of one file drawn at once. The rest comes on demand. */
const SHOWN = 800
const VIEW = 'orbit.kanban.diff'

/** What the reviewer marked on the changes, shared by the diff and the buttons below it. */
export type Marks = { files: string[]; unticked: string[]; notes: Note[]; cut: boolean; omitted: boolean; ranges: Record<string, string[]>; dropped: Record<string, string[]> }
export const NO_MARKS: Marks = { files: [], unticked: [], notes: [], cut: false, omitted: false, ranges: {}, dropped: {} }
export type Reviewing = { marks: Marks; set: (next: (m: Marks) => Marks) => void }

function NoteForm({ onSave }: { onSave: (note: string) => void }) {
  const [note, setNote] = useState('')
  return (
    <form className="noteform" onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); if (!note.trim()) return; e.currentTarget.parentElement?.querySelector<HTMLElement>('.diffline')?.focus(); onSave(note.trim()) }}>
      <TextField label={t('kanban.ship.note')} value={note} onChange={setNote} maxLength={500} autoFocus autoComplete="off" />
      <Button type="submit" className="btn small" disabled={!note.trim()}>{t('kanban.ship.addNote')}</Button>
    </form>
  )
}

const kindOf = (l: string) => (l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : 'same')

type Noting = { at: string | null; setAt: (id: string | null) => void; review: Reviewing }

/** One line: its number, its sign and its words. While reviewing it takes a note. */
function Line({ id, row, side, path, noting }: { id: string; row: Row; path: string; side?: 'old' | 'new'; noting?: Noting }) {
  const n = side ? row[side] : row.new ?? row.old
  const words = <><span className="ln" aria-hidden="true">{n ?? ''}</span><span className="sign">{row.l[0] ?? ' '}</span><span className="code">{tokens(row.l.slice(1), path).map((x, i) => (x.c ? <span key={i} className={`tk-${x.c}`}>{x.t}</span> : x.t))}</span></>
  const noted = noting?.review.marks.notes.filter((m) => m.path === path && m.line === row.l && m.at === n) ?? []
  return (
    <div>
      {noting
        ? <Button type="button" className={`diffline ${kindOf(row.l)}`} aria-expanded={noting.at === id} onClick={() => noting.setAt(noting.at === id ? null : id)}>{words}</Button>
        : <span className={`diffline ${kindOf(row.l)}`}>{words}</span>}
      {noted.map((m, i) => <p key={i} className="noted">{m.note}</p>)}
      {noting?.at === id && <NoteForm onSave={(note) => { noting.review.set((m) => ({ ...m, notes: [...m.notes, { path, line: row.l, at: n, note }] })); noting.setAt(null) }} />}
    </div>
  )
}

function Lines({ hunk, prefix, split, path, noting }: { hunk: Hunk; prefix: string; split: boolean; path: string; noting?: Noting }) {
  if (!split) return <>{hunk.rows.map((r, i) => <Line key={i} id={`${prefix}:${i}`} row={r} path={path} noting={noting} />)}</>
  return (
    <>
      {pairs(hunk.rows).map(([a, b], i) => (
        <div key={i} className={a === b ? 'pair same' : 'pair'}>
          {a ? <Line id={`${prefix}:${i}a`} row={a} side="old" path={path} noting={a === b ? undefined : noting} /> : <span />}
          {b ? <Line id={`${prefix}:${i}b`} row={b} side="new" path={path} noting={noting} /> : <span />}
        </div>
      ))}
    </>
  )
}

function FileBody({ f, review, noNotes, split }: { f: FileDiff; review?: Reviewing; noNotes?: boolean; split: boolean }) {
  const hunks = useMemo(() => hunksOf(f), [f])
  const [at, setAt] = useState<string | null>(null)
  const [most, setMost] = useState(SHOWN)
  const noting = review && !noNotes ? { at, setAt, review } : undefined
  // Single hunks can only be picked in a file that was there before and stays.
  const pickable = !!review && !review.marks.cut && hunks.length > 1 && !review.marks.unticked.includes(f.path)
  const gone = review?.marks.dropped[f.path] ?? []
  let drawn = 0
  return (
    <div className={split ? 'runlog diff split' : 'runlog diff'} tabIndex={0} role="region" aria-label={f.path}>
      {hunks.map((h) => {
        if (drawn >= most) return null
        const rows = h.rows.slice(0, most - drawn)
        drawn += rows.length
        const kept = !gone.includes(h.range)
        return (
          <section key={h.range} className={kept ? 'hunk' : 'hunk out'}>
            <p className="hunkhead">
              {pickable && <Check label={t('kanban.diff.keepHunk', { at: h.range })} checked={kept} onChange={(on) => review!.set((m) => ({ ...m, dropped: { ...m.dropped, [f.path]: on ? gone.filter((r) => r !== h.range) : [...gone, h.range] } }))} />}
              <span>{h.header}</span>
              {!kept && <span className="m">{t('kanban.diff.leftOut')}</span>}
            </p>
            <Lines hunk={{ ...h, rows }} prefix={h.range} split={split} path={f.path} noting={noting} />
          </section>
        )
      })}
      {!hunks.length && <span className="tool">{f.lines.find((l) => /^(Binary files|new file|deleted file|old mode)/.test(l)) ?? t('kanban.diff.noLines')}</span>}
      {hunks.reduce((n, h) => n + h.rows.length, 0) > most && <Button type="button" className="btn small" onClick={() => setMost(most + SHOWN * 2)}>{t('kanban.diff.more')}</Button>}
    </div>
  )
}

const folder = (path: string) => path.slice(0, path.lastIndexOf('/') + 1)

/** The changes on the branch of the card, as a tree of files. While reviewing, files and hunks can be left out and lines noted. */
export function Diff({ text, review, noNotes, failed = 0 }: { text: string; review?: Reviewing; noNotes?: boolean; failed?: number }) {
  const files = useMemo(() => [...diffFiles(text)].sort((a, b) => folder(a.path).localeCompare(folder(b.path)) || a.path.localeCompare(b.path)), [text])
  const flagged = useMemo(() => risks(files), [files])
  const cut = cutShort(text)
  const unread = bared(text)
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [split, setSplit] = useState(() => localStorage.getItem(VIEW) === 'split')
  // A file without its lines was not read, so it starts left out.
  useEffect(() => {
    review?.set((m) => ({
      ...m, cut, omitted: files.some((x) => x.omitted), files: files.map((x) => x.path), notes: noNotes ? [] : m.notes,
      ranges: Object.fromEntries(files.map((x) => [x.path, hunksOf(x).map((h) => h.range)])),
      unticked: [...new Set([...m.unticked, ...files.filter((x) => x.omitted && !m.files.includes(x.path)).map((x) => x.path)])],
    }))
  }, [text, !review])
  // The first file worth reading is open from the start.
  const first = files.find((f) => !f.omitted && !folded(f))?.path
  const view = (on: boolean) => { setSplit(on); localStorage.setItem(VIEW, on ? 'split' : 'unified') }
  return (
    <>
      <div className="diffbar">
        <h4>{t('kanban.run.changes')} <span className="m">{t('kanban.ship.files', { count: files.length })}</span></h4>
        <span className="added num">+{files.reduce((n, f) => n + f.added, 0)}</span><span className="removed num">−{files.reduce((n, f) => n + f.removed, 0)}</span>
        <div className="seg" role="group" aria-label={t('kanban.diff.view')}>
          <Button type="button" className="btn small" aria-pressed={!split} onClick={() => view(false)}>{t('kanban.diff.unified')}</Button>
          <Button type="button" className="btn small" aria-pressed={split} onClick={() => view(true)}>{t('kanban.diff.split')}</Button>
        </div>
      </div>
      {(!!flagged.length || failed > 0) && (
        <ul className="risks" aria-label={t('kanban.diff.risk.title')}>
          {failed > 0 && <li className="bad"><Icon name="fail" size={14} />{t('kanban.diff.risk.checks', { count: failed })}</li>}
          {flagged.map((r) => <li key={r.code}><Icon name="alert" size={14} /><strong>{tx(`kanban.diff.risk.${r.code}`, r.code)}</strong> <span className="m mono">{r.paths.slice(0, 3).join(', ')}{r.paths.length > 3 ? ` +${r.paths.length - 3}` : ''}</span></li>)}
        </ul>
      )}
      {unread && <p className="m">{t('kanban.diff.onComputer')}</p>}
      <ul className="difffiles">
        {files.map((f, i) => {
          const kept = !review?.marks.unticked.includes(f.path)
          const why = folded(f)
          const shown = open[f.path] ?? f.path === first
          const dir = folder(f.path)
          return (
            <li key={f.path}>
              {dir && dir !== folder(files[i - 1]?.path ?? '') && <p className="difffolder">{dir}</p>}
              <div className={dir ? 'difffile in' : 'difffile'}>
                {review && !cut && <Check label={t('kanban.ship.keep', { file: f.path })} checked={kept} onChange={(on) => review.set((m) => ({ ...m, unticked: on ? m.unticked.filter((p) => p !== f.path) : [...m.unticked, f.path] }))} />}
                {unread ? <span className="mono">{f.path.slice(dir.length)}</span> : <Button type="button" className="textlink" aria-expanded={shown} aria-label={f.path} onClick={() => setOpen({ ...open, [f.path]: !shown })}><Icon name={shown ? 'down' : 'right'} size={14} /><span>{f.path.slice(dir.length)}</span></Button>}
                {why && <span className="difftag">{t(`kanban.diff.${why}`)}</span>}
                <span className="num added">+{f.added}</span><span className="num removed">−{f.removed}</span>
              </div>
              {f.omitted && <p className="m diffomitted">{t(review && !kept ? 'kanban.ship.omittedOut' : 'kanban.ship.omitted')}</p>}
              {shown && !unread && !f.omitted && <FileBody f={f} review={review} noNotes={noNotes} split={split} />}
            </li>
          )
        })}
      </ul>
      {cut && <p className="m">{t('kanban.run.longDiff')}</p>}
    </>
  )
}
