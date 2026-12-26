import { type FormEvent, lazy, Suspense, useEffect, useState } from 'react'
import { act, send, toast } from '../actions'
import { api } from '../api'
import { dateTime } from '../format'
import { t } from '../i18n'
import { MAX_ABOUT, MAX_SKILL, parseSkill, SKILL_NAME, writeSkill } from '../skill'
import type { SkillInfo } from '../types'
import { Button } from '../ui/button'
import { TextArea, TextField } from '../ui/form'
import { Confirm, ErrorState, Modal, Skeleton } from '../ui/kit'
import { Picker } from '../ui/picker'

const SkillReview = lazy(() => import('./SkillReview'))
const base = '/api/m/tools/skills'
type Version = { id: number; at: number; source: string; files: number }
type Draft = { name: string; description: string; body: string; source: string; enabled: boolean; files?: { path: string; size: number }[]; versions?: Version[] }

/** Writes a skill, or imports one. An empty name makes a new one. */
export default function SkillForm({ name, onClose }: { name: string; onClose: () => void }) {
  const [s, setS] = useState<Draft | null>(name ? null : { name: '', description: '', body: '', source: '', enabled: true })
  const [url, setUrl] = useState('')
  const [error, setError] = useState('')
  const [removing, setRemoving] = useState(false)
  const [version, setVersion] = useState<number | null>(null)
  useEffect(() => {
    let current = true
    if (name) api<Omit<SkillInfo, 'files'> & { body: string; files: { path: string; size: number }[]; versions: Version[] }>(`${base}/${name}`).then((x) => current && setS(x), (e) => current && setError(e.message))
    return () => { current = false }
  }, [name])
  if (removing) return <Confirm title={t('skills.removeTitle', { name })} text={t('skills.removeText')} action={t('common.delete')} onClose={() => setRemoving(false)} onYes={async () => { if (await send(`${base}/${name}`, 'DELETE', undefined, t('skills.removed'))) onClose() }} />
  if (version) return <Suspense fallback={null}><SkillReview name={name} version={version} onNext={onClose} onClose={() => setVersion(null)} /></Suspense>
  const set = (over: Partial<Draft>) => setS((x) => x && { ...x, ...over })
  // A whole SKILL.md in the text box fills the other fields too.
  const write = (body: string) => {
    const p = body.startsWith('---') ? parseSkill(body) : null
    set(p?.description ? { ...p, name: name || p.name } : { body })
  }
  const load = () => act(async () => {
    const f = await api<Omit<Draft, 'enabled'>>(`${base}/fetch`, 'POST', { url })
    set({ ...f, name: name || f.name })
  }, t('skills.fetched'))
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (s && (await send(`${base}/${s.name}`, 'PUT', { description: s.description, body: s.body, source: s.source, enabled: s.enabled, create: !name }))) onClose()
  }
  const copy = () => s && navigator.clipboard.writeText(writeSkill(s)).then(() => toast.success(t('agents.copied')), () => toast.error(t('agents.copyFailed')))
  return (
    <Modal title={name || t('skills.add')} onClose={onClose} className="wideform">
      {error ? <ErrorState message={error} /> : !s ? <Skeleton rows={5} /> : (
        <form onSubmit={submit}>
          {!name && (
            <div className="toolbar ruleform bare">
              <TextField label={t('skills.github')} placeholder={t('skills.githubExample')} type="url" value={url} onChange={setUrl} autoComplete="off" />
              <Button type="button" className="btn" disabled={!url} onClick={load}>{t('skills.fetch')}</Button>
            </div>
          )}
          <div className="formgrid">
            {!name && <TextField label={t('common.name')} value={s.name} onChange={(v) => set({ name: v })} maxLength={64} required placeholder={t('skills.nameExample')} />}
            <Picker label={t('skills.use')} value={s.enabled ? 'on' : 'off'} onChange={(v) => set({ enabled: v === 'on' })} options={[['on', t('tools.on')], ['off', t('tools.off')]]} />
            <div className="wide"><TextField label={t('skills.when')} value={s.description} onChange={(v) => set({ description: v })} maxLength={MAX_ABOUT} required /></div>
            <div className="wide"><TextArea label={t('skills.body')} placeholder={t('skills.bodyExample')} value={s.body} onChange={write} rows={14} /></div>
            <p className="m wide">{s.name && !SKILL_NAME.test(s.name) ? t('skills.badName') : t(s.source ? 'skills.review' : 'skills.noSecrets')}</p>
            {!!s.files?.length && <p className="m wide">{t('skills.withFiles', { files: s.files.slice(0, 30).map((f) => f.path).join(', ') + (s.files.length > 30 ? `, … (${s.files.length})` : '') })}</p>}
            {!!s.versions?.length && (
              <div className="wide">
                <p className="m">{t('skills.versions')}</p>
                <div className="row wrap">{s.versions.map((v) => <Button key={v.id} type="button" className="btn small" onClick={() => setVersion(v.id)}>{dateTime(v.at)}</Button>)}</div>
              </div>
            )}
          </div>
          <div className="row end">
            {name && <Button type="button" className="btn danger" onClick={() => setRemoving(true)}>{t('common.delete')}</Button>}
            {name && <Button type="button" className="btn" onClick={copy}>{t('skills.copy')}</Button>}
            <Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" className="primary" disabled={!SKILL_NAME.test(s.name) || !s.body.trim() || s.body.length > MAX_SKILL}>{t('common.save')}</Button>
          </div>
        </form>
      )}
    </Modal>
  )
}
