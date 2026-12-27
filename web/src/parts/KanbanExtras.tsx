import { useEffect, useState } from 'react'
import { api } from '../api'
import { t } from '../i18n'
import { useLive } from '../live'
import { Button } from '../ui/button'
import { FilePick } from '../ui/file'
import { Icon } from '../ui/icons'
import { Picker } from '../ui/picker'

export const MAX_SKILLS = 5

/** Skills from the library that go along with the task. */
export function SkillPick({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const q = useLive<{ skills: { name: string; description: string }[] }>('/api/m/kanban/skills')
  const all = q.data?.skills ?? []
  if (!all.length && !value.length) return null
  const rest = all.filter((s) => !value.includes(s.name))
  return (
    <div className="extras">
      {value.length < MAX_SKILLS && (
        <Picker label={t('kanban.compose.skills')} custom={false} value="" onChange={(s) => s && onChange([...value, s])}
          options={[['', t('kanban.compose.addSkill')] as const, ...rest.map((s) => [s.name, s.name] as const)]} />
      )}
      <Chips items={value} remove={(s) => onChange(value.filter((x) => x !== s))} />
    </div>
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
  return <Picker label={t('kanban.compose.point')} custom={false} value="" onChange={(f) => f && onPick(f)} options={[['', t('kanban.compose.addFile')] as const, ...files.map((f) => [f, f] as const)]} />
}

export const MAX_ATTACH = 1024 * 1024
export const cleanName = (name: string) => name.replace(/[^A-Za-z0-9 ._-]+/g, '_').replace(/^[^A-Za-z0-9]+/, '').slice(0, 100) || 'file'
export const base64 = (file: File) => new Promise<string>((done, fail) => {
  const r = new FileReader()
  r.onload = () => done(String(r.result).split(',')[1] ?? '')
  r.onerror = () => fail(r.error)
  r.readAsDataURL(file)
})

/** Files for a card that is not saved yet. They are sent right after it. */
export function Attach({ files, onChange }: { files: File[]; onChange: (f: File[]) => void }) {
  return (
    <div className="extras">
      <p><FilePick label={t('kanban.files.add')} disabled={files.length >= 5} onPick={(f) => onChange([...files.filter((x) => x.name !== f.name), f])} /> <span className="m">{t('kanban.compose.pasteHint')}</span></p>
      <Chips items={files.map((f) => f.name)} remove={(n) => onChange(files.filter((f) => f.name !== n))} />
    </div>
  )
}
