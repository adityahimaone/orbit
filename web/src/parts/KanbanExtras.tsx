import { useEffect, useState } from 'react'
import { api } from '../api'
import { t } from '../i18n'
import { useLive } from '../live'
import { Button } from '../ui/button'
import { Icon } from '../ui/icons'
import { type Choice, Picker } from '../ui/picker'

export const MAX_SKILLS = 5

/** Skills from the library that go along with the task. `bare`: the caller shows the picked ones. */
export function SkillPick({ value, onChange, bare }: { value: string[]; onChange: (v: string[]) => void; bare?: boolean }) {
  const q = useLive<{ skills: { name: string; description: string }[] }>('/api/m/kanban/skills')
  const all = q.data?.skills ?? []
  if (!all.length && !value.length) return null
  const rest = all.filter((s) => !value.includes(s.name))
  return (
    <>
      {value.length < MAX_SKILLS && !!rest.length && (
        <Picker label={t('kanban.compose.skills')} action={t('kanban.compose.addSkill')} value="" onChange={(s) => onChange([...value, s])} options={rest.map((s): Choice => [s.name, s.name, { note: s.description }])} />
      )}
      {!bare && <Chips items={value} remove={(s) => onChange(value.filter((x) => x !== s))} />}
    </>
  )
}

export function Chips({ items, remove }: { items: string[]; remove: (v: string) => void }) {
  if (!items.length) return null
  return (
    <ul className="chips">
      {items.map((s) => (
        <li key={s} className="chip"><span>{s}</span><Button type="button" className="icon" aria-label={`${t('kanban.remove')}: ${s}`} onClick={() => remove(s)}><Icon name="x" size={12} /></Button></li>
      ))}
    </ul>
  )
}

/** Points the task at a file of the workspace. The names come from the computer itself. */
export function WorkspaceFile({ machine, workspace, onPick }: { machine: string; workspace: string; onPick: (path: string) => void }) {
  const [files, setFiles] = useState<string[]>([])
  useEffect(() => {
    let gone = false
    setFiles([])
    if (!machine || machine === 'auto' || !workspace) return
    // A computer that is away, or an older orbit-link, simply offers no list.
    api<{ files: string[] }>(`/api/m/kanban/files?machine=${encodeURIComponent(machine)}&workspace=${encodeURIComponent(workspace)}`).then((r) => { if (!gone) setFiles(r.files) }, () => {})
    return () => { gone = true }
  }, [machine, workspace])
  if (!files.length) return null
  return <Picker label={t('kanban.compose.point')} action={t('kanban.compose.addFile')} value="" onChange={onPick} options={files.map((f): Choice => { const at = f.lastIndexOf('/'); return [f, f.slice(at + 1), at > 0 ? { note: f.slice(0, at) } : undefined] })} />
}

export const MAX_ATTACH = 1024 * 1024
export const cleanName = (name: string) => name.replace(/[^A-Za-z0-9 ._-]+/g, '_').replace(/^[^A-Za-z0-9]+/, '').slice(0, 100) || 'file'
export const base64 = (file: File) => new Promise<string>((done, fail) => {
  const r = new FileReader()
  r.onload = () => done(String(r.result).split(',')[1] ?? '')
  r.onerror = () => fail(r.error)
  r.readAsDataURL(file)
})
