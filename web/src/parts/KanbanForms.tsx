import { useState, type FormEvent } from 'react'
import { act, send } from '../actions'
import { api } from '../api'
import { targetOf } from '../delegate'
import { said, startCard } from '../delegateRun'
import { t } from '../i18n'
import { type CardMode, type CardStatus, labelsOf, modes, startable } from '../kanban'
import type { KanbanBoards, KanbanDetail } from '../types'
import { Button } from '../ui/button'
import { DateField } from '../ui/date'
import { TextArea, TextField } from '../ui/form'
import { Confirm, Modal, Segmented } from '../ui/kit'
import { Picker } from '../ui/picker'
import { Attach, base64, cleanName, MAX_ATTACH, SkillPick, WorkspaceFile } from './KanbanExtras'
import { KanbanTarget, keepTarget } from './KanbanTarget'

type Board = KanbanBoards['boards'][number]
const at = '/api/m/kanban'

/** `done` gets the board to show next, or null when this one is gone. */
export function BoardForm({ board, done, onClose }: { board?: Board; done: (id: string | null) => void; onClose: () => void }) {
  const [name, setName] = useState(board?.name ?? '')
  const [emoji, setEmoji] = useState(board?.emoji ?? '')
  const [removing, setRemoving] = useState(false)
  const [agents, setAgents] = useState(board?.agents ?? 'write')
  const save = async (archived: boolean) => {
    let id = board?.id ?? ''
    const ok = await act(async () => {
      if (board) await api(`${at}/boards/${id}`, 'PUT', { name, emoji, archived, agents })
      else id = (await api<{ id: string }>(`${at}/boards`, 'POST', { name, emoji })).id
    })
    if (ok) { done(id); onClose() }
  }
  const archived = !!board?.archived_at
  return (
    <Modal title={t(board ? 'kanban.editBoard' : 'kanban.newBoard')} onClose={onClose}>
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); void save(archived) }}>
        <TextField label={t('common.name')} value={name} onChange={setName} required maxLength={60} autoFocus />
        <TextField label={t('kanban.emoji')} value={emoji} onChange={setEmoji} maxLength={16} />
        {board && <Picker label={t('kanban.agents')} value={agents} options={(['write', 'read', 'none'] as const).map((a) => [a, t(`kanban.access.${a}`)] as const)} onChange={setAgents} />}
        <div className="row end">
          {board && <Button type="button" className="btn danger" onClick={() => setRemoving(true)}>{t('kanban.deleteBoard')}</Button>}
          {board && <Button type="button" className="btn" onClick={() => save(!archived)}>{t(archived ? 'kanban.unarchive' : 'kanban.archive')}</Button>}
          <Button type="submit" className="primary" disabled={!name.trim()}>{t('common.save')}</Button>
        </div>
      </form>
      {removing && board && (
        <Confirm
          title={t('kanban.deleteBoardTitle', { name: board.name })} text={t('kanban.deleteBoardText', { count: board.cards })} action={t('common.delete')} onClose={() => setRemoving(false)}
          onYes={async () => { if (await send(`${at}/boards/${board.id}`, 'DELETE', undefined, t('kanban.boardDeleted'))) { done(null); onClose() } }}
        />
      )}
    </Modal>
  )
}

const levels = ['0', '1', '2', '3'] as const

export function CardForm({ board, card, onClose }: { board: string; card?: KanbanDetail; onClose: () => void }) {
  const [form, setForm] = useState({
    title: card?.title ?? '', prompt: card?.prompt ?? '', acceptance: card?.acceptance ?? '', due: card?.due ?? '', labels: card?.labels.join(', ') ?? '',
    priority: String(card?.priority ?? 0) as (typeof levels)[number], mode: (card?.mode ?? 'tracker') as CardMode, status: 'todo' as CardStatus,
    machine: card?.machine ?? '', workspace: card?.workspace ?? '', harness: card?.harness ?? '', model: card?.model ?? '', effort: card?.effort ?? '', skills: card?.skills ?? [],
  })
  const [version] = useState(card?.version)
  const [busy, setBusy] = useState(false)
  const [files, setFiles] = useState<File[]>([])
  const set = (v: Partial<typeof form>) => setForm((f) => ({ ...f, ...v }))
  // A task without a title takes its first line.
  const title = form.title.trim() || form.prompt.trim().split('\n')[0].slice(0, 200)
  // A new card with a place to run can start at once.
  const canStart = !card && !!form.workspace
  const save = async (start: boolean) => {
    if (busy || !title) return
    setBusy(true)
    const { status, ...rest } = { ...form, title, priority: Number(form.priority), labels: labelsOf(form.labels) }
    let id = ''
    const ok = card
      ? await send(`${at}/cards/${card.id}`, 'PATCH', { ...rest, version })
      : await act(async () => { id = (await api<{ id: string }>(`${at}/boards/${board}/cards`, 'POST', { ...rest, status: start ? 'todo' : status })).id }, t('kanban.added'))
    for (const f of ok && !card ? files : []) {
      await act(async () => { await api(`${at}/cards/${id}/files`, 'POST', { name: cleanName(f.name), data: await base64(f) }) })
    }
    // Apart from the save, so that a passkey that is asked for again does not add the card twice.
    let after = { waiting: false }
    if (ok && start) { keepTarget(targetOf(form)); await act(async () => { after = await startCard(id, targetOf(form), false) }, () => said(after)) }
    setBusy(false)
    if (ok) onClose()
  }
  return (
    <Modal title={t(card ? 'kanban.editCard' : 'kanban.newCard')} className="composer" onClose={onClose}>
      <form
        onSubmit={(e: FormEvent) => { e.preventDefault(); void save(canStart) }}
        // A screenshot pasted into the task goes along as a file.
        onPaste={(e) => {
          const pasted = [...e.clipboardData.files].filter((f) => f.size <= MAX_ATTACH)
          if (card || !pasted.length) return
          e.preventDefault()
          setFiles((now) => [...now, ...pasted.map((f, i) => new File([f], `pasted-${now.length + i + 1}-${cleanName(f.name)}`, { type: f.type }))].slice(0, 5))
        }}
      >
        <TextArea label={t('kanban.prompt')} placeholder={t('kanban.promptHint')} value={form.prompt} onChange={(prompt) => set({ prompt })} autoFocus={!card} rows={6} />
        {!card && <Attach files={files} onChange={(f) => setFiles(f.filter((x) => x.size <= MAX_ATTACH))} />}
        <TextField label={t('kanban.title')} placeholder={t('kanban.titleHint')} value={form.title} onChange={(title) => set({ title })} maxLength={200} />
        {/* Choosing a place to run means a harness is to work on it. */}
        <KanbanTarget optional value={form} onChange={(v) => set({ ...v, ...(v.workspace && !form.workspace ? { mode: 'managed' as const } : {}) })} />
        <div className="runwith">
          <WorkspaceFile machine={form.machine} workspace={form.workspace} onPick={(p) => set({ prompt: `${form.prompt}${form.prompt && !/\s$/.test(form.prompt) ? ' ' : ''}@${p} ` })} />
          <SkillPick value={form.skills} onChange={(skills) => set({ skills })} />
        </div>
        <TextArea label={t('kanban.acceptance')} placeholder={t('kanban.acceptanceHint')} value={form.acceptance} onChange={(acceptance) => set({ acceptance })} rows={2} />
        <div className="formgrid">
          {!card && <Picker label={t('kanban.column')} value={form.status} options={startable.map((s) => [s, t(`kanban.status.${s}`)] as const)} onChange={(status) => set({ status })} />}
          <Picker label={t('kanban.priority')} value={form.priority} options={levels.map((l) => [l, t(`kanban.level.p${l}`)] as const)} onChange={(priority) => set({ priority })} />
          <DateField label={t('kanban.due')} value={form.due} onChange={(due) => set({ due })} />
          <TextField label={t('kanban.labels')} value={form.labels} onChange={(labels) => set({ labels })} autoComplete="off" />
        </div>
        <div className="field"><span aria-hidden="true">{t('kanban.mode')}</span><Segmented label={t('kanban.mode')} value={form.mode} options={modes.map((m) => [m, t(`kanban.modes.${m}`)] as const)} onChange={(mode) => set({ mode })} /></div>
        <p className="m">{t(`kanban.modeNote.${form.mode}`)}</p>
        <div className="row end composerfoot">
          <Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button>
          {canStart && <Button type="button" className="btn" disabled={busy || !title} onClick={() => save(false)}>{t('common.save')}</Button>}
          <Button type="submit" className="primary" disabled={busy || !title}>{t(canStart ? 'kanban.target.save' : 'common.save')}</Button>
        </div>
      </form>
    </Modal>
  )
}
