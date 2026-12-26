import { useState } from 'react'
import { send, toast } from '../actions'
import { api, reason } from '../api'
import { t } from '../i18n'
import type { KanbanDetail } from '../types'
import { Button } from '../ui/button'
import { FilePick } from '../ui/file'

const MAX = 1024 * 1024
const base64 = (file: File) => new Promise<string>((done, fail) => {
  const r = new FileReader()
  r.onload = () => done(String(r.result).split(',')[1] ?? '')
  r.onerror = () => fail(r.error)
  r.readAsDataURL(file)
})

/** Small files that go along with the task of a card. */
export function KanbanFiles({ card, readOnly }: { card: KanbanDetail; readOnly: boolean }) {
  const [busy, setBusy] = useState(false)
  const at = `/api/m/kanban/cards/${card.id}/files`
  const add = async (file: File) => {
    if (file.size > MAX) return toast.warning(reason('too_many_files'))
    setBusy(true)
    await send(at, 'POST', { name: file.name.replace(/[^A-Za-z0-9 ._-]+/g, '_').replace(/^[^A-Za-z0-9]+/, '').slice(0, 100) || 'file', data: await base64(file) }, t('kanban.files.added'))
    setBusy(false)
  }
  const save = async (id: number) => {
    const f = await api<{ name: string; data: string }>(`${at}/${id}`).catch((e: Error) => void toast.error(e.message))
    if (!f) return
    const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))]))
    Object.assign(document.createElement('a'), { href: url, download: f.name }).click()
    URL.revokeObjectURL(url)
  }
  return (
    <>
      <h3>{t('kanban.files.title')}</h3>
      {!!card.files.length && (
        <ul className="offers list">
          {card.files.map((f) => (
            <li key={f.id}>
              <div><Button type="button" className="textlink" onClick={() => save(f.id)}>{f.name}</Button><p className="m">{t('kanban.files.size', { kb: Math.max(1, Math.round(f.size / 1024)) })}</p></div>
              <Button type="button" className="btn small danger" aria-label={`${t('kanban.remove')}: ${f.name}`} onClick={() => send(`${at}/${f.id}`, 'DELETE')}>{t('kanban.remove')}</Button>
            </li>
          ))}
        </ul>
      )}
      {!readOnly && <p><FilePick label={t('kanban.files.add')} disabled={busy} onPick={add} /></p>}
    </>
  )
}
