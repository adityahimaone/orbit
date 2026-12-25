import { useState, type FormEvent } from 'react'
import { act } from '../actions'
import { api } from '../api'
import { t } from '../i18n'
import { Button } from '../ui/button'
import { Check } from '../ui/checkbox'
import { SecretField, TextField } from '../ui/form'
import { Empty, Modal } from '../ui/kit'

type Found = { boards: { id: string; name: string; cards: number; left_out: number; here: number }[]; office: number }
const at = '/api/m/kanban/studio'

/** Copies boards from Switchyard Studio. The token stays in this window and is gone when it closes. */
export function KanbanImport({ done, onClose }: { done: (board: string) => void; onClose: () => void }) {
  const [url, setUrl] = useState('')
  const [token, setToken] = useState('')
  const [found, setFound] = useState<Found | null>(null)
  const [chosen, setChosen] = useState(new Set<string>())
  const [step, setStep] = useState('')
  const [busy, setBusy] = useState(false)
  const look = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    await act(async () => {
      const f = await api<Found>(`${at}/preview`, 'POST', { url, token })
      setFound(f)
      setChosen(new Set(f.boards.map((b) => b.id)))
    }, t('kanban.import.read'))
    setBusy(false)
  }
  const copy = async () => {
    setBusy(true)
    let first = ''
    const ok = await act(async () => {
      for (const b of found!.boards.filter((x) => chosen.has(x.id))) {
        setStep(t('kanban.import.step', { name: b.name }))
        const { board } = await api<{ board: string }>(`${at}/import`, 'POST', { url, token, board: b.id })
        first ||= board
        for (let from: number | null = 0; from !== null;) from = (await api<{ next: number | null }>(`${at}/comments`, 'POST', { url, token, board: b.id, from })).next
      }
    }, t('kanban.import.done'))
    setStep('')
    setBusy(false)
    if (ok) { if (first) done(first); onClose() }
  }
  const toggle = (id: string, on: boolean) => { const next = new Set(chosen); if (on) next.add(id); else next.delete(id); setChosen(next) }
  const skipped = found ? found.boards.reduce((n, b) => n + b.left_out, 0) : 0
  return (
    <Modal title={t('kanban.import.title')} onClose={onClose}>
      <p className="m">{t('kanban.import.lead')}</p>
      {!found ? (
        <form onSubmit={look}>
          <TextField label={t('kanban.import.url')} value={url} onChange={setUrl} required type="url" autoComplete="off" spellCheck={false} />
          <SecretField label={t('kanban.import.token')} value={token} onChange={setToken} />
          <div className="row end"><Button type="submit" className="primary" disabled={busy || !url || !token}>{t('kanban.import.look')}</Button></div>
        </form>
      ) : (
        <>
          {found.boards.length ? (
            <ul className="offers list">
              {found.boards.map((b) => (
                <li key={b.id}>
                  <div>{b.name}<p className="m">{t('kanban.import.cards', { count: b.cards })}{b.here ? ` · ${t('kanban.import.here', { count: b.here })}` : ''}</p></div>
                  <Check label={b.name} checked={chosen.has(b.id)} onChange={(on) => toggle(b.id, on)} />
                </li>
              ))}
            </ul>
          ) : <Empty>{t('kanban.import.none')}</Empty>}
          {!!(found.office || skipped) && <p className="m">{t('kanban.import.office', { boards: found.office, cards: skipped })}</p>}
          {step && <p className="m" role="status">{step}</p>}
          <div className="row end">
            <Button type="button" className="btn" onClick={() => setFound(null)}>{t('kanban.import.back')}</Button>
            <Button type="button" className="primary" disabled={busy || !chosen.size} onClick={copy}>{t('kanban.import.go')}</Button>
          </div>
        </>
      )}
    </Modal>
  )
}
