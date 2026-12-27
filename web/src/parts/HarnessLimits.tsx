import { useState } from 'react'
import { send } from '../actions'
import { t } from '../i18n'
import { modelsOf } from '../models'
import type { KanbanComputers, KanbanLimits } from '../types'
import { Button } from '../ui/button'
import { Check } from '../ui/checkbox'
import { TextField } from '../ui/form'
import { Picker } from '../ui/picker'
import { Chips } from './KanbanExtras'
import { modelChoices } from './KanbanTarget'
import { HarnessTag } from './HarnessTag'

type Machine = KanbanComputers['machines'][number]
const NONE: KanbanLimits = { harness: '', enabled: true, day: 0, at_once: 0, minutes: 0, turns: 0, budget: 0, models: [], quiet_from: '', quiet_to: '', tz: '' }
const NUMBERS = ['day', 'at_once', 'minutes', 'turns', 'budget'] as const

/** One harness on one computer: its switch, and what Orbit holds it to. */
function Limit({ m, harness }: { m: Machine; harness: string }) {
  const saved = m.limits?.find((l) => l.harness === harness) ?? { ...NONE, harness }
  const [v, setV] = useState(saved)
  const [text, setText] = useState(() => Object.fromEntries(NUMBERS.map((k) => [k, saved[k] ? String(saved[k]) : ''])))
  const [open, setOpen] = useState(false)
  const info = m.harnesses?.find((h) => h.id === harness)
  const put = (next: KanbanLimits) => {
    const { harness: _, ...body } = next
    return send(`/api/m/kanban/harness/${m.id}/${harness}`, 'PUT', { ...body, tz: Intl.DateTimeFormat().resolvedOptions().timeZone }, t('common.saved'))
  }
  return (
    <li className="limit">
      <div className="row">
        <HarnessTag id={harness} />
        <span className="m">{info ? t('kanban.limits.version', { version: info.version || '?' }) : m.harnesses?.length ? t('kanban.run.notInstalled') : ''}</span>
        <Check label={t('kanban.limits.on', { harness })} checked={v.enabled} onChange={async (enabled) => { const next = { ...saved, enabled }; if (await put(next)) setV((now) => ({ ...now, enabled })) }} />
        <span>{t(v.enabled ? 'kanban.limits.isOn' : 'kanban.limits.isOff')}</span>
        <Button type="button" className="btn small" aria-expanded={open} onClick={() => setOpen(!open)}>{t('kanban.limits.edit')}</Button>
      </div>
      {open && (
        <form onSubmit={(e) => { e.preventDefault(); void put({ ...v, ...Object.fromEntries(NUMBERS.map((k) => [k, Number(text[k].replace(',', '.')) || 0])) }) }}>
          <div className="formgrid">
            {NUMBERS.map((k) => <TextField key={k} label={t(`kanban.limits.${k}`)} inputMode="decimal" placeholder={t('kanban.limits.none')} value={text[k]} onChange={(x) => setText({ ...text, [k]: x })} autoComplete="off" />)}
            <TextField label={t('kanban.limits.quietFrom')} placeholder="22:00" value={v.quiet_from} onChange={(quiet_from) => setV({ ...v, quiet_from })} maxLength={5} autoComplete="off" />
            <TextField label={t('kanban.limits.quietTo')} placeholder="07:00" value={v.quiet_to} onChange={(quiet_to) => setV({ ...v, quiet_to })} maxLength={5} autoComplete="off" />
            <Picker label={t('kanban.limits.models')} custom value="" onChange={(x) => x && !v.models.includes(x) && setV({ ...v, models: [...v.models, x] })}
              options={[['', t('kanban.limits.anyModel')], ...modelChoices(harness, modelsOf(harness, info?.models ?? []).filter((x) => !v.models.includes(x.id))).slice(1)]} />
          </div>
          <Chips items={v.models} remove={(x) => setV({ ...v, models: v.models.filter((y) => y !== x) })} />
          <p className="m">{t('kanban.limits.note')}</p>
          <div className="row end"><Button type="submit" className="btn">{t('common.save')}</Button></div>
        </form>
      )}
    </li>
  )
}

/** Every harness that is installed on a computer, or that one of its workspaces names. */
export function HarnessLimits({ m }: { m: Machine }) {
  const all = [...new Set([...(m.harnesses ?? []).map((h) => h.id), ...m.workspaces.flatMap((w) => w.harness)])]
  if (!all.length) return null
  return (
    <>
      <h3>{t('kanban.limits.title')}</h3>
      <ul className="list">{all.map((h) => <Limit key={`${h}:${JSON.stringify(m.limits?.find((l) => l.harness === h) ?? null)}`} m={m} harness={h} />)}</ul>
    </>
  )
}
