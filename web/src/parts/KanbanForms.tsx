import { useState, type FormEvent } from 'react'
import { act, send } from '../actions'
import { api } from '../api'
import { t } from '../i18n'
import type { KanbanBoards } from '../types'
import { Button } from '../ui/button'
import { TextField } from '../ui/form'
import { Confirm, Modal } from '../ui/kit'
import { Picker } from '../ui/picker'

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
