import { useState, type FormEvent } from 'react'
import { send } from '../actions'
import { t } from '../i18n'
import type { AppMonitor } from '../types'
import { Button } from '../ui/button'
import { TextField } from '../ui/form'
import { Modal } from '../ui/kit'
import { Picker } from '../ui/picker'

const text = (m: AppMonitor | null, slow: number) => ({
  name: m?.name ?? '', grp: m?.grp ?? 'vps', url: m?.url ?? 'https://', unit: m?.unit ?? '', script: m?.script ?? '',
  field: m?.expect.field ?? '', equals: m?.expect.equals ?? '', word: m?.expect.word ?? '', date: m?.expect.date ?? '', days: String(m?.expect.days ?? 1),
  slow_ms: String(m?.slow_ms ?? slow), fail_after: String(m?.fail_after ?? 3),
})

/** Adds an app, or edits one. */
export default function AppForm({ monitor, slow = 2000, workers = [], onClose }: { monitor: AppMonitor | null; slow?: number; workers?: string[]; onClose: () => void }) {
  const [f, setF] = useState(() => text(monitor, slow))
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }))
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const input = {
      name: f.name, grp: f.grp, url: f.url, unit: f.unit, script: f.script, slow_ms: Number(f.slow_ms), fail_after: Number(f.fail_after), enabled: monitor?.enabled ?? true,
      expect: { field: f.field, equals: f.equals, word: f.word, date: f.date, days: Number(f.days) },
    }
    if (await send(monitor ? `/api/m/apps/monitors/${monitor.id}` : '/api/m/apps/monitors', monitor ? 'PUT' : 'POST', input)) onClose()
  }
  return (
    <Modal title={monitor ? t('apps.editTitle', { name: monitor.name }) : t('apps.addTitle')} onClose={onClose} className="wideform">
      <form onSubmit={submit}>
        <div className="formgrid">
          <TextField label={t('common.name')} value={f.name} onChange={set('name')} maxLength={60} required autoFocus />
          <Picker label={t('apps.group')} value={f.grp} onChange={set('grp')} options={[['vps', t('apps.groups.vps')], ['cloudflare', t('apps.groups.cloudflare')], ['other', t('apps.groups.other')]]} />
          <div className="wide"><TextField label={t('apps.url')} type="url" value={f.url} onChange={set('url')} maxLength={300} required /></div>
          <div className="wide"><TextField label={t('apps.unit')} value={f.unit} onChange={set('unit')} maxLength={80} autoCapitalize="none" /></div>
          <div className="wide">
            {workers.length
              ? <Picker label={t('apps.script')} value={f.script} onChange={set('script')} options={[['', t('apps.noScript')], ...[...new Set([...workers, ...(f.script ? [f.script] : [])])].map((w) => [w, w] as [string, string])]} />
              : <TextField label={t('apps.script')} value={f.script} onChange={set('script')} maxLength={63} autoCapitalize="none" />}
          </div>
          <TextField label={t('apps.field')} value={f.field} onChange={set('field')} maxLength={80} autoCapitalize="none" />
          <TextField label={t('apps.equals')} value={f.equals} onChange={set('equals')} maxLength={80} required={!!f.field} autoCapitalize="none" />
          <TextField label={t('apps.dateField')} value={f.date} onChange={set('date')} maxLength={80} autoCapitalize="none" />
          <TextField label={t('apps.maxDays')} value={f.days} onChange={set('days')} inputMode="numeric" pattern="[0-9]+" />
          <TextField label={t('apps.word')} value={f.word} onChange={set('word')} maxLength={80} />
          <TextField label={t('apps.slowMs')} value={f.slow_ms} onChange={set('slow_ms')} inputMode="numeric" pattern="[0-9]+" required />
          <TextField label={t('apps.failAfter')} value={f.fail_after} onChange={set('fail_after')} inputMode="numeric" pattern="[0-9]+" required />
        </div>
        <div className="row end"><Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" className="primary">{t('common.save')}</Button></div>
      </form>
    </Modal>
  )
}
