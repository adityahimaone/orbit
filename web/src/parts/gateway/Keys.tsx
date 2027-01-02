// The keys of your own tools, as 9Router lists them: one button makes one, and it is shown once.
import { useState } from 'react'
import { toast } from '../../actions'
import { age, date } from '../../format'
import { type GatewayDay, unpriced, withKey, withoutKey } from '../../gateway'
import { t } from '../../i18n'
import { Button } from '../../ui/button'
import { Option } from '../../ui/checkbox'
import { TextField } from '../../ui/form'
import { Icon } from '../../ui/icons'
import { Card, Confirm, Modal, Status } from '../../ui/kit'
import { Toggle } from '../../ui/switch'
import { Copy } from '../Copy'
import { newKey } from '../passkeySign'
import { type Gateway, useChange } from './change'
import { money as usd } from './money'

const EXAMPLE = 'claude-code'
const masked = (hint?: string) => `ogw_${'•'.repeat(18)}${hint ?? ''}`

type Form = { name: string; fresh: boolean; restrict: boolean; combos: string[]; budget: string; rpm: string; disabled: boolean }

export function Keys(props: Gateway & { days: GatewayDay[] }) {
  const { snapshot, reported, now, live, days } = props
  const { send, can } = useChange(props)
  const [form, setForm] = useState<Form | null>(null)
  const [shown, setShown] = useState<{ name: string; key: string } | null>(null)
  const [asking, setAsking] = useState<{ name: string; what: 'remove' | 'renew' } | null>(null)
  const [busy, setBusy] = useState(false)
  const all = snapshot.combos.map((c) => c.name)
  const mine = snapshot.overrides.keys ?? {}
  const combosOf = (name: string) => mine[name]?.combos ?? all
  const limited = (name: string) => all.some((c) => !combosOf(name).includes(c))

  const save = async (f: Form) => {
    setBusy(true)
    const made = f.fresh ? await newKey() : undefined
    const ok = await send(withKey(snapshot, {
      name: f.name.trim(), disabled: f.disabled, budget: Number(f.budget || 0), rpm: Number(f.rpm || 0), combos: f.restrict ? f.combos : all,
      made: made && { hash: made.hash, hint: made.hint, at: now },
    }))
    setBusy(false)
    if (!ok) return
    setForm(null)
    // Only now: a key that was never sent would not work.
    if (made) setShown({ name: f.name.trim(), key: made.key })
  }
  const agent = (name: string) => snapshot.agent_keys.find((a) => a.name === name)!
  const edit = (name: string, v: Partial<Parameters<typeof withKey>[1]>) => {
    const a = agent(name)
    return send(withKey(snapshot, { name, disabled: a.disabled, budget: a.daily_budget_usd, rpm: a.requests_per_minute, combos: combosOf(name), ...v }))
  }
  const renew = async (name: string) => {
    const made = await newKey()
    if (await edit(name, { made: { hash: made.hash, hint: made.hint, at: now } })) setShown({ name, key: made.key })
  }
  // A name can be used again: what an older key of that name did does not count.
  const lastUsed = ({ name, created_at: since = 0 }: { name: string; created_at?: number }) => {
    const from = new Date(since * 1000).toISOString().slice(0, 10)
    const recent = snapshot.recent?.find((r) => r.agent_key === name && r.at >= since)
    if (recent) return t('gateway.keys.used', { when: age(recent.at, now * 1000) })
    const day = days.filter((d) => d.agent_key === name && d.requests > 0 && (since ? d.day > from : true)).at(-1)?.day
    return day ? t('gateway.keys.used', { when: date(day) }) : t('gateway.keys.unused')
  }
  const open = () => setForm({ name: '', fresh: true, restrict: false, combos: all, budget: '', rpm: '', disabled: false })
  const create = <Button type="button" className="primary" disabled={!can} onClick={open}><Icon name="plus" size={14} />{t('gateway.create')}</Button>

  return (
    <Card title={t('gateway.apiKeys')} note={t('gateway.keys.required')} actions={create}>
      {!snapshot.agent_keys.length ? (
        <div className="gwempty">
          <Icon name="key" size={24} />
          <p><strong>{t('gateway.keys.none')}</strong></p>
          <p className="m">{t('gateway.keys.noneNote')}</p>
        </div>
      ) : (
        <ul className="list gwkeys">
          {snapshot.agent_keys.map((a) => {
            const over = live && a.daily_budget_usd > 0 && a.spent_today_usd >= a.daily_budget_usd
            const coming = mine[a.name]?.hash !== reported.overrides.keys?.[a.name]?.hash
            const facts = [
              a.created_at ? t('gateway.keys.created', { when: date(new Date(a.created_at * 1000).toISOString()) }) : '', lastUsed(a),
              a.daily_budget_usd > 0 ? t('gateway.spent', { spent: usd(a.spent_today_usd), budget: usd(a.daily_budget_usd) }) : a.spent_today_usd > 0 ? t('gateway.keys.spent', { spent: usd(a.spent_today_usd) }) : '',
              a.requests_per_minute > 0 ? t('gateway.keys.rpm', { count: a.requests_per_minute }) : '',
              a.places?.length ? t('gateway.keys.places', { list: a.places.map((p) => p.country).join(', ') }) : '',
              a.name in mine && limited(a.name) ? t('gateway.keys.only', { list: combosOf(a.name).join(', ') }) : '',
            ].filter(Boolean)
            return (
              <li key={a.name} className={a.disabled ? 'dim' : undefined}>
                <div>
                  <p className="row"><strong>{a.name}</strong>{coming ? <Status s="unknown" label={t('gateway.keys.coming')} /> : over && <Status s="warn" label={t('gateway.over')} />}</p>
                  <p className="gwmono gwmask">{masked(a.hint)}</p>
                  <p className="m">{facts.join(' · ')}</p>
                </div>
                <div className="row">
                  <Button type="button" className="btn small" disabled={!can} aria-label={t('gateway.keys.edit', { name: a.name })} onClick={() => setForm({ name: a.name, fresh: false, restrict: limited(a.name), combos: combosOf(a.name), budget: a.daily_budget_usd ? String(a.daily_budget_usd) : '', rpm: a.requests_per_minute ? String(a.requests_per_minute) : '', disabled: a.disabled })}>{t('gateway.combo.editShort')}</Button>
                  {a.name in mine && <>
                    <Button type="button" className="btn small" disabled={!can} aria-label={t('gateway.keys.renew', { name: a.name })} onClick={() => setAsking({ name: a.name, what: 'renew' })}>{t('gateway.keys.renewShort')}</Button>
                    <Button type="button" className="btn small danger" disabled={!can} aria-label={t('gateway.keys.remove', { name: a.name })} onClick={() => setAsking({ name: a.name, what: 'remove' })}>{t('gateway.add.remove')}</Button>
                  </>}
                  <Toggle label={t('gateway.edit.on', { name: a.name })} checked={!a.disabled} disabled={!can} onChange={(on) => { void edit(a.name, { disabled: !on }) }} />
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {form && <KeyForm form={form} set={setForm} busy={busy} mine={form.fresh || form.name in mine} {...props} onSave={save} />}
      {shown && (
        <Modal title={t('gateway.keys.made', { name: shown.name })} onClose={() => setShown(null)}>
          <div className="linksetup">
            <p className="m">{t('gateway.keys.once')}</p>
            <Copy label={t('gateway.keys.value')} text={shown.key} />
            <div className="row end"><Button type="button" className="primary" onClick={() => setShown(null)}>{t('gateway.keys.copied')}</Button></div>
          </div>
        </Modal>
      )}
      {asking?.what === 'remove' && <Confirm title={t('gateway.keys.remove', { name: asking.name })} text={t('gateway.keys.removeText')} action={t('gateway.add.remove')} onClose={() => setAsking(null)} onYes={() => { void send(withoutKey(snapshot, asking.name)) }} />}
      {asking?.what === 'renew' && <Confirm title={t('gateway.keys.renew', { name: asking.name })} text={t('gateway.keys.renewText')} action={t('gateway.keys.renewShort')} onClose={() => setAsking(null)} onYes={() => { void renew(asking.name) }} />}
    </Card>
  )
}

function KeyForm({ form, set, busy, mine, snapshot, onSave }: Gateway & { form: Form; set: (f: Form | null) => void; busy: boolean; mine: boolean; onSave: (f: Form) => Promise<void> }) {
  const name = form.name.trim()
  const taken = form.fresh && snapshot.agent_keys.some((a) => a.name === name)
  const budget = Number(form.budget || 0), rpm = Number(form.rpm || 0)
  const combos = form.restrict ? form.combos : snapshot.combos.map((c) => c.name)
  const wrongBudget = !Number.isFinite(budget) || budget < 0, wrongRpm = !Number.isInteger(rpm) || rpm < 0
  // The gateway would refuse it a moment later, so it is said here.
  const noPrice = budget > 0 && !wrongBudget ? unpriced(snapshot, combos) : undefined
  const ready = !!name && !taken && !wrongBudget && !wrongRpm && !noPrice && (!form.restrict || combos.length > 0)
  const submit = () => { if (ready && !busy) void onSave(form).catch(() => toast.error(t('gateway.edit.fix'))) }
  return (
    <Modal title={form.fresh ? t('gateway.create') : t('gateway.keys.edit', { name: form.name })} onClose={() => set(null)}>
      <form className="addform" onSubmit={(e) => { e.preventDefault(); submit() }}>
        {form.fresh && <TextField label={t('gateway.keys.name')} placeholder={EXAMPLE} value={form.name} onChange={(v) => set({ ...form, name: v })} error={taken ? t('gateway.keys.taken') : undefined} autoComplete="off" autoFocus />}
        <div className="gwtwo">
          <TextField label={t('gateway.budgetShort')} placeholder={t('gateway.keys.noLimit')} inputMode="decimal" value={form.budget} onChange={(v) => set({ ...form, budget: v })} error={wrongBudget ? t('gateway.edit.fix') : noPrice ? t('gateway.keys.noPrice', { model: noPrice }) : undefined} />
          <TextField label={t('gateway.rpmShort')} placeholder={snapshot.default_rpm ? String(snapshot.default_rpm) : t('gateway.keys.noLimit')} inputMode="numeric" value={form.rpm} onChange={(v) => set({ ...form, rpm: v })} error={wrongRpm ? t('gateway.edit.fix') : undefined} />
        </div>
        {mine && snapshot.combos.length > 0 && (
          <div className="gwrestrict">
            <div><p><strong>{t('gateway.keys.restrict')}</strong></p><p className="m">{t('gateway.keys.restrictNote')}</p></div>
            <Toggle label={t('gateway.keys.restrict')} checked={form.restrict} onChange={(restrict) => set({ ...form, restrict })} />
          </div>
        )}
        {mine && form.restrict && (
          <div className="gwpicks">
            {snapshot.combos.map((c) => <Option key={c.name} label={c.name} checked={form.combos.includes(c.name)} onChange={(on) => set({ ...form, combos: on ? [...form.combos, c.name] : form.combos.filter((x) => x !== c.name) })} />)}
          </div>
        )}
        <div className="row end">
          <Button type="button" className="btn" onClick={() => set(null)}>{t('common.cancel')}</Button>
          <Button type="submit" className="primary" disabled={!ready || busy}>{t(form.fresh ? 'gateway.create' : 'gateway.edit.sign')}</Button>
        </div>
      </form>
    </Modal>
  )
}
