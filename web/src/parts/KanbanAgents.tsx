import { useState } from 'react'
import { send } from '../actions'
import { reason } from '../api'
import { t } from '../i18n'
import { useLive } from '../live'
import type { KanbanAgentsFile } from '../types'
import { Button } from '../ui/button'
import { TextArea } from '../ui/form'
import { Load, Modal } from '../ui/kit'

const LIMIT = 32 * 1024

function Editor({ at, workspace, file, onClose }: { at: string; workspace: string; file: KanbanAgentsFile; onClose: () => void }) {
  // The hash of what was read goes with the save, so that a newer text is not written over.
  const [read] = useState(file)
  const [text, setText] = useState(file.content)
  const [busy, setBusy] = useState(false)
  return (
    <form onSubmit={async (e) => {
      e.preventDefault()
      setBusy(true)
      if (await send(at, 'PUT', { content: text, rev: read.hash }, t('common.saved'))) onClose()
      setBusy(false)
    }}>
      <TextArea label={t('kanban.agentsFile.title', { workspace })} placeholder={t('kanban.agentsFile.placeholder')} value={text} onChange={setText} rows={18} error={text.length > LIMIT ? reason('agents_too_long') : undefined} />
      <p className="m">{t('kanban.agentsFile.note')}</p>
      <div className="row end">
        <Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button>
        <Button type="submit" className="primary" disabled={busy || text === read.content || text.length > LIMIT}>{t('common.save')}</Button>
      </div>
    </form>
  )
}

/** AGENTS.md of a workspace, read from its computer and written back there. */
export function AgentsFile({ machine, workspace, onClose }: { machine: string; workspace: string; onClose: () => void }) {
  const at = `/api/m/kanban/workspaces/${machine}/${workspace}/agents`
  const q = useLive<KanbanAgentsFile>(at)
  return (
    <Modal title={t('kanban.agentsFile.title', { workspace })} onClose={onClose} className="composer">
      <div className="pad"><Load q={q}>{(file) => <Editor at={at} workspace={workspace} file={file} onClose={onClose} />}</Load></div>
    </Modal>
  )
}
