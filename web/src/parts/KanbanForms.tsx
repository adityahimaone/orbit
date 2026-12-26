import { useState, type FormEvent } from 'react'
import { act, send } from '../actions'
import { api } from '../api'
import { startsOnMove, targetOf } from '../delegate'
import { said, startCard } from '../delegateRun'
import { t } from '../i18n'
import { type CardMode, type CardStatus, labelsOf, modes, startable } from '../kanban'
import type { KanbanBoards, KanbanDetail } from '../types'
import { Button } from '../ui/button'
import { DateField } from '../ui/date'
import { TextArea, TextField } from '../ui/form'
import { Confirm, Modal, Segmented } from '../ui/kit'
import { Picker } from '../ui/picker'
import { KanbanTarget } from './KanbanTarget'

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
    machine: card?.machine ?? '', workspace: card?.workspace ?? '', harness: card?.harness ?? '', model: card?.model ?? '',
  })
  // Saving a new card in To do starts it, when it has a folder.
  const starts = !card && startsOnMove({ ...form, status: 'backlog' }, form.status)
  // The version this form was opened with: a change made elsewhere since then is not overwritten.
  const [version] = useState(card?.version)
  const set = (v: Partial<typeof form>) => setForm((f) => ({ ...f, ...v }))
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const { status, ...rest } = { ...form, priority: Number(form.priority), labels: labelsOf(form.labels) }
    let id = ''
    const ok = card
      ? await send(`${at}/cards/${card.id}`, 'PATCH', { ...rest, version })
      : await act(async () => { id = (await api<{ id: string }>(`${at}/boards/${board}/cards`, 'POST', { ...rest, status })).id }, t('kanban.added'))
    // Apart from the save, so that a passkey that is asked for again does not add the card twice.
    let after = { waiting: false }
    if (ok && starts) await act(async () => { after = await startCard(id, targetOf(form), false) }, () => said(after))
    if (ok) onClose()
  }
  return (
    <Modal title={t(card ? 'kanban.editCard' : 'kanban.newCard')} onClose={onClose}>
      <form onSubmit={submit}>
        <TextField label={t('kanban.title')} value={form.title} onChange={(title) => set({ title })} required maxLength={200} autoFocus />
        <TextArea label={t('kanban.prompt')} placeholder={t('kanban.promptHint')} value={form.prompt} onChange={(prompt) => set({ prompt })} />
        <TextArea label={t('kanban.acceptance')} placeholder={t('kanban.acceptanceHint')} value={form.acceptance} onChange={(acceptance) => set({ acceptance })} rows={3} />
        <div className="formgrid">
          {!card && <Picker label={t('kanban.column')} value={form.status} options={startable.map((s) => [s, t(`kanban.status.${s}`)] as const)} onChange={(status) => set({ status })} />}
          <Picker label={t('kanban.priority')} value={form.priority} options={levels.map((l) => [l, t(`kanban.level.p${l}`)] as const)} onChange={(priority) => set({ priority })} />
          <DateField label={t('kanban.due')} value={form.due} onChange={(due) => set({ due })} />
        </div>
        <TextField label={t('kanban.labels')} value={form.labels} onChange={(labels) => set({ labels })} autoComplete="off" />
        <div className="field"><span aria-hidden="true">{t('kanban.mode')}</span><Segmented label={t('kanban.mode')} value={form.mode} options={modes.map((m) => [m, t(`kanban.modes.${m}`)] as const)} onChange={(mode) => set({ mode })} /></div>
        <p className="m">{t(`kanban.modeNote.${form.mode}`)}</p>
        {/* Choosing a folder means a harness is to work on it. */}
        <KanbanTarget value={form} onChange={(v) => set({ ...v, ...(v.workspace && !form.workspace ? { mode: 'managed' as const } : {}) })} />
        <div className="row end">
          <Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" className="primary" disabled={!form.title.trim()}>{t(starts ? 'kanban.target.save' : 'common.save')}</Button>
        </div>
      </form>
    </Modal>
  )
}
