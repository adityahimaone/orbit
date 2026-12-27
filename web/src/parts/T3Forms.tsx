import { useState, type FormEvent } from 'react'
import { send } from '../actions'
import { t } from '../i18n'
import { useLive } from '../live'
import type { T3Connection, T3Options } from '../types'
import { Button } from '../ui/button'
import { Check } from '../ui/checkbox'
import { TextArea, TextField } from '../ui/form'
import { Empty, Load, Modal } from '../ui/kit'
import { Picker } from '../ui/picker'
import { useRequest } from './T3Thread'

const at = (c: T3Connection) => `/api/m/t3/connections/${c.id}`
/** Full access is not offered: that is a choice to make in T3 Code itself. */
const modes = ['approval-required', 'auto-accept-edits', 'auto'] as const

/** `left`: how many more projects fit next to those of other computers. */
export function T3Projects({ connection: c, max, left, onClose }: { connection: T3Connection; max: number; left: number; onClose: () => void }) {
  const q = useLive<T3Options>(`${at(c)}/options`)
  const [chosen, setChosen] = useState(() => new Set(c.projects.map((p) => p.id)))
  const toggle = (id: string, on: boolean) => { const next = new Set(chosen); if (on) next.add(id); else next.delete(id); setChosen(next) }
  const save = async (all: T3Options) => {
    // A chosen project that was deleted in T3 Code since is dropped here.
    if (await send(`${at(c)}/projects`, 'PUT', { projects: all.projects.filter((p) => chosen.has(p.id)).map((p) => p.id) }, t('t3.chosen'))) onClose()
  }
  return (
    <Modal title={t('t3.chooseTitle')} onClose={onClose}>
      <p className="m">{t('t3.chooseLead', { max })}</p>
      <Load q={q}>
        {(data) => (
          <>
            {data.projects.length ? (
              <ul className="offers list">
                {data.projects.map((p) => (
                  <li key={p.id}><div>{p.title}{!p.git && <p className="m">{t('t3.noGit')}</p>}</div><Check label={p.title} checked={chosen.has(p.id)} disabled={!chosen.has(p.id) && chosen.size >= left} onChange={(on) => toggle(p.id, on)} /></li>
                ))}
              </ul>
            ) : <Empty>{t('t3.noProjects')}</Empty>}
            {!!data.hidden && <p className="m">{t('t3.officeHidden', { count: data.hidden })}</p>}
            <div className="row end">
              <Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button>
              <Button type="button" className="primary" onClick={() => { void save(data) }}>{t('common.save')}</Button>
            </div>
          </>
        )}
      </Load>
    </Modal>
  )
}

export function T3Start({ connection: c, onClose, initial, started }: { connection: T3Connection; onClose: () => void; initial?: { message: string; title: string }; started?: () => unknown }) {
  const { data } = useLive<T3Options>(`${at(c)}/options`)
  const [form, setForm] = useState({ project: c.projects[0].id, message: initial?.message ?? '', title: initial?.title ?? '', mode: modes[0] as (typeof modes)[number], model: '', branch: '' })
  const [busy, setBusy] = useState(false)
  const set = (v: Partial<typeof form>) => setForm({ ...form, ...v })
  const request = useRequest(JSON.stringify(form))
  const models = data?.models ?? []
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const m = models[Number(form.model || -1)]
    setBusy(true)
    const ok = await send(`${at(c)}/threads`, 'POST', { ...form, model: m ? { provider: m.provider, model: m.model } : null, request }, t('t3.started'))
    setBusy(false)
    if (ok) { await started?.(); onClose() }
  }
  return (
    <Modal title={t('t3.start')} onClose={onClose}>
      <form onSubmit={submit}>
        <Picker label={t('t3.project')} value={form.project} options={c.projects.map((p) => [p.id, p.title] as const)} onChange={(project) => set({ project })} />
        <TextArea label={t('t3.message')} placeholder={t('t3.messageHint')} value={form.message} onChange={(message) => set({ message })} autoFocus />
        <TextField label={t('t3.title')} value={form.title} onChange={(title) => set({ title })} maxLength={100} />
        <Picker label={t('t3.modeLabel')} value={form.mode} options={modes.map((m) => [m, t(`t3.mode.${m}`)] as const)} onChange={(mode) => set({ mode })} />
        <p className="m">{t(`t3.modeNote.${form.mode}`)}</p>
        {!!models.length && <Picker label={t('t3.model')} value={form.model} options={[['', t('t3.modelDefault')] as const, ...models.map((m, i) => [String(i), m.label] as const)]} onChange={(model) => set({ model })} />}
        <TextField label={t('t3.branch')} placeholder={t('t3.branchHint')} value={form.branch} onChange={(branch) => set({ branch })} maxLength={200} autoComplete="off" spellCheck={false} />
        <div className="row end">
          <Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" className="primary" disabled={busy || !form.message.trim()}>{t('t3.startGo')}</Button>
        </div>
      </form>
    </Modal>
  )
}
