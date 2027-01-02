import { useEffect, useRef, useState, type FormEvent } from 'react'
import { act, send, toast } from '../actions'
import { api, reason } from '../api'
import { type Draft, type Field, MAX_LABEL, MAX_TEXT, MAX_TITLE, type Problem, problems, titleOf } from '../cardRules'
import { fitTarget, harnessInfo, targetOf } from '../delegate'
import { said, startCard } from '../delegateRun'
import { number, today } from '../format'
import { harnessName } from '../harness'
import { t, tx } from '../i18n'
import { type CardStatus, MAX_LABELS, modes, startable } from '../kanban'
import { useLive } from '../live'
import { modelName } from '../models'
import type { KanbanDetail, KanbanTargets } from '../types'
import { Button } from '../ui/button'
import { Option } from '../ui/checkbox'
import { DateField } from '../ui/date'
import { FilePick } from '../ui/file'
import { TagField, TextArea, TextField } from '../ui/form'
import { Icon } from '../ui/icons'
import { Confirm, Modal, Segmented } from '../ui/kit'
import { Picker } from '../ui/picker'
import { BranchPicker } from './KanbanBase'
import { base64, Chips, cleanName, MAX_ATTACH, SkillPick, WorkspaceFile } from './KanbanExtras'
import { fitOptions, KanbanTarget, keepTarget, lastTarget, WorkOptions } from './KanbanTarget'

const at = '/api/m/kanban'
const levels = ['0', '1', '2', '3'] as const
const MAX_FILES = 5
const MODE = 'orbit.kanban.mode'
const draftKey = (board: string) => `orbit.kanban.draft.${board}`

const EMPTY: Draft = { title: '', prompt: '', acceptance: '', due: '', labels: [], priority: '0', mode: 'tracker', skills: [], interview: false, base: '', engine: '', branch: '', fallback: '', machine: '', workspace: '', harness: '', model: '', effort: '' }

/** What was written last time and never saved. */
function kept(board: string): Draft | null {
  try { const d = JSON.parse(localStorage.getItem(draftKey(board)) ?? 'null'); return d && titleOf(d) ? { ...EMPTY, ...d } : null } catch { return null }
}
const fresh = (): Draft => {
  const mode = localStorage.getItem(MODE) === 'managed' ? 'managed' : 'tracker'
  return { ...EMPTY, mode, ...(mode === 'managed' ? lastTarget() : {}) }
}
const fromCard = (c: KanbanDetail): Draft => ({ title: c.title, prompt: c.prompt, acceptance: c.acceptance, due: c.due, labels: c.labels, priority: String(c.priority), mode: c.mode, skills: c.skills, interview: c.interview, base: c.base, engine: c.engine, branch: c.branch, fallback: c.fallback, ...targetOf(c) })

/**
 * Writes a card: the task on the left, who works on it and where on the right. A new card that is
 * closed unsaved is kept as a draft for its board. `labels` are the ones the board already uses.
 */
export function CardForm({ board, name = '', card, managed, labels = [], onClose }: { board: string; name?: string; card?: KanbanDetail; managed?: boolean; labels?: string[]; onClose: () => void }) {
  const [draft] = useState(() => (card ? null : kept(board)))
  const [form, setForm] = useState<Draft>(() => ({ ...(card ? fromCard(card) : draft ?? fresh()), ...(managed ? { mode: 'managed' as const } : {}) }))
  const [restored, setRestored] = useState(!!draft)
  const [first] = useState(form)
  const [status, setStatus] = useState<CardStatus>('todo')
  const [version] = useState(card?.version)
  const [busy, setBusy] = useState(false)
  const [files, setFiles] = useState<File[]>([])
  const [leaving, setLeaving] = useState(false)
  /** Problems are shown from the first try on, and go away while they are put right. */
  const [tried, setTried] = useState<'save' | 'start' | null>(null)
  const [round, setRound] = useState(0)
  const box = useRef<HTMLFormElement>(null)
  const machines = useLive<KanbanTargets>(`${at}/targets`).data?.machines ?? null
  const set = (v: Partial<Draft>) => setForm((f) => ({ ...f, ...v }))
  const dirty = JSON.stringify(form) !== JSON.stringify(first)
  const canStart = !card && form.mode === 'managed'
  const wrong = tried ? problems(form, tried === 'start', machines) : {}
  const says = (k: Field) => { const p: Problem | undefined = wrong[k]; return p && t(`kanban.wrong.${p}`, { max: number(k === 'labels' ? MAX_LABELS : MAX_TEXT), harness: harnessName(form.harness) }) }

  // A card for a harness starts at a place, also before the owner ever chose one.
  useEffect(() => {
    if (!card && machines && form.mode === 'managed' && !form.machine) set(fitTarget(machines, lastTarget()))
  }, [machines, form.mode])
  // What was typed survives a closed dialog or a reload.
  useEffect(() => {
    if (card) return
    const id = window.setTimeout(() => (titleOf(form) ? localStorage.setItem(draftKey(board), JSON.stringify(form)) : localStorage.removeItem(draftKey(board))), 300)
    return () => clearTimeout(id)
  }, [form, card, board])
  // After a try that found something, the first field that is wrong gets the focus.
  useEffect(() => { if (round) box.current?.querySelector<HTMLElement>('[aria-invalid=true]')?.focus() }, [round])

  // A harness starts where the last one was sent, or at what is offered.
  const by = (mode: Draft['mode']) => set({ mode })
  const attach = (more: File[]) => {
    const room = more.filter((f) => f.size <= MAX_ATTACH)
    const all = [...files.filter((x) => !room.some((f) => f.name === x.name)), ...room]
    if (room.length < more.length || all.length > MAX_FILES || all.reduce((n, f) => n + f.size, 0) > MAX_ATTACH) toast.warning(reason('too_many_files'))
    else setFiles(all)
  }
  const save = async (start: boolean) => {
    if (busy) return
    if (Object.keys(problems(form, start, machines)).length) { setTried(start ? 'start' : 'save'); return setRound((n) => n + 1) }
    setBusy(true)
    const place = form.mode === 'managed' ? targetOf(form) : { machine: '', workspace: '', harness: '', model: '', effort: '' }
    const body = { ...form, ...place, ...fitOptions(machines ?? [], place, form), base: place.workspace ? form.base : '', title: titleOf(form), priority: Number(form.priority) }
    let id = ''
    const ok = card
      ? await send(`${at}/cards/${card.id}`, 'PATCH', { ...body, version })
      : await act(async () => { id = (await api<{ id: string }>(`${at}/boards/${board}/cards`, 'POST', { ...body, status: form.mode === 'managed' && status === 'in_progress' ? 'todo' : status })).id }, t('kanban.added'))
    if (!ok) return setBusy(false)
    for (const f of card ? [] : files) await act(async () => { await api(`${at}/cards/${id}/files`, 'POST', { name: cleanName(f.name), data: await base64(f) }) })
    if (!card) { localStorage.removeItem(draftKey(board)); localStorage.setItem(MODE, form.mode) }
    // Apart from the save, so that a passkey that is asked for again does not add the card twice.
    let after = { waiting: false }
    if (start) { keepTarget(place); await act(async () => { after = await startCard(id, place, false) }, () => said(after)) }
    setBusy(false)
    onClose()
  }
  const close = () => (card && dirty ? setLeaving(true) : onClose())
  const place = machines?.find((m) => m.id === form.machine)
  const summary = form.mode === 'managed' && form.machine
    ? [form.machine === 'auto' ? t('kanban.run.any') : place?.name ?? form.machine, form.workspace, harnessName(form.harness), form.model && modelName(form.harness, form.model, harnessInfo(machines ?? [], form.machine, form.harness)?.models), form.effort && tx(`kanban.effort.${form.effort}`, form.effort)].filter(Boolean)
    : []
  return (
    <Modal title={t(card ? 'kanban.editCard' : 'kanban.newCard')} note={name} className="composer" onClose={close}>
      <form
        ref={box} noValidate onSubmit={(e: FormEvent) => { e.preventDefault(); void save(canStart) }}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void save(canStart) } }}
        // A screenshot pasted into the task goes along as a file.
        onPaste={(e) => {
          const pasted = [...e.clipboardData.files]
          if (card || !pasted.length) return
          e.preventDefault()
          attach(pasted.map((f, i) => new File([f], `pasted-${files.length + i + 1}-${cleanName(f.name)}`, { type: f.type })))
        }}
      >
        <div className="composerbody">
          <div className="composermain">
            {restored && <p className="note"><span>{t('kanban.compose.restored')}</span><Button type="button" className="btn small" onClick={() => { localStorage.removeItem(draftKey(board)); setForm(fresh()); setFiles([]); setRestored(false) }}>{t('kanban.compose.startOver')}</Button></p>}
            <TextField label={t('kanban.title')} placeholder={t('kanban.titleHint')} value={form.title} onChange={(title) => set({ title })} maxLength={MAX_TITLE} autoComplete="off" autoFocus />
            <TextArea label={t('kanban.prompt')} placeholder={t('kanban.promptHint')} value={form.prompt} onChange={(prompt) => set({ prompt })} rows={8} error={says('prompt')} />
            <div className="composertools">
              {!card && <FilePick label={t('kanban.files.add')} disabled={files.length >= MAX_FILES} onPick={(f) => attach([f])} />}
              {form.mode === 'managed' && <WorkspaceFile machine={form.machine} workspace={form.workspace} onPick={(p) => set({ prompt: `${form.prompt}${form.prompt && !/\s$/.test(form.prompt) ? ' ' : ''}@${p} ` })} />}
              {form.mode === 'managed' && <SkillPick bare value={form.skills} onChange={(skills) => set({ skills })} />}
              {!card && <span className="m">{t('kanban.compose.pasteHint')}</span>}
            </div>
            <Chips items={files.map((f) => f.name)} remove={(n) => setFiles(files.filter((f) => f.name !== n))} />
            {form.mode === 'managed' && <Chips items={form.skills} remove={(s) => set({ skills: form.skills.filter((x) => x !== s) })} />}
            <TextArea label={t('kanban.acceptance')} placeholder={t('kanban.acceptanceHint')} value={form.acceptance} onChange={(acceptance) => set({ acceptance })} rows={3} error={says('acceptance')} />
          </div>
          <div className="composerside">
            <div className="field"><span aria-hidden="true">{t('kanban.mode')}</span><Segmented label={t('kanban.mode')} value={form.mode} options={modes.map((m) => [m, t(`kanban.modes.${m}`)] as const)} onChange={by} /></div>
            {form.mode === 'managed' ? (
              <>
                {/* A branch of one workspace means nothing in another. */}
                <KanbanTarget optional value={form} onChange={(v) => set(v.workspace === form.workspace ? v : { ...v, base: '' })} />
                {form.workspace && <BranchPicker machine={form.machine} workspace={form.workspace} value={form.base} onChange={(base) => set({ base })} />}
                {form.workspace && <WorkOptions at={form} value={form} onChange={set} />}
                {says('target') && wrong.target !== 'foreign' && <p className="wrong" role="alert"><Icon name="alert" size={14} />{says('target')}</p>}
                <div className="interview"><Option label={t('kanban.interview.on')} checked={form.interview} onChange={(interview) => set({ interview })} /><p className="m">{t('kanban.interview.note')}</p></div>
              </>
            ) : <p className="m">{t('kanban.modeNote.tracker')}</p>}
            <div className="composermeta">
              {!card && form.mode === 'tracker' && <Picker label={t('kanban.column')} value={status} options={startable.map((s) => [s, t(`kanban.status.${s}`)] as const)} onChange={setStatus} />}
              <Picker label={t('kanban.priority')} value={form.priority} options={levels.map((l) => [l as string, t(`kanban.level.p${l}`)] as const)} onChange={(priority) => set({ priority })} />
              <DateField label={t('kanban.due')} value={form.due} onChange={(due) => set({ due })} quick />
              {!!form.due && form.due < today() && form.due !== first.due && <p className="m warnink wide">{t('kanban.compose.past')}</p>}
              <div className="wide"><TagField label={t('kanban.labels')} placeholder={t('kanban.labelsHint')} value={form.labels} onChange={(next) => set({ labels: next })} max={MAX_LABELS} longest={MAX_LABEL} suggestions={labels} error={says('labels')} /></div>
            </div>
          </div>
        </div>
        <footer className="composerfoot">
          <p className="where">{summary.join(' › ')}</p>
          <Button type="button" className="btn back" onClick={close}>{t('common.cancel')}</Button>
          {canStart && <Button type="button" className="btn" disabled={busy} onClick={() => save(false)}>{t('kanban.compose.onlySave')}</Button>}
          <Button type="submit" className="primary" disabled={busy}>{t(canStart ? 'kanban.target.save' : 'common.save')}</Button>
        </footer>
      </form>
      {leaving && <Confirm title={t('kanban.compose.leaveTitle')} text={t('kanban.compose.leaveText')} action={t('kanban.compose.leave')} onClose={() => setLeaving(false)} onYes={onClose} />}
    </Modal>
  )
}
