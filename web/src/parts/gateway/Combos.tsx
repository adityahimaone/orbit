// Combos as 9Router lists them: the name, its models in order, the strategy, and what to do with it.
import { useState } from 'react'
import { toast } from '../../actions'
import { type GatewaySnapshot, type Step, strategies, withCombo } from '../../gateway'
import { presetOf, removable, withoutCombo } from '../../gateway-catalog'
import { t } from '../../i18n'
import { Button } from '../../ui/button'
import { SearchBox, TextField } from '../../ui/form'
import { Icon } from '../../ui/icons'
import { Card, Confirm, Empty, Locked, Modal } from '../../ui/kit'
import { Picker } from '../../ui/picker'
import { type Gateway, useChange } from './change'
import { ProviderMark } from './mark'

type Combo = GatewaySnapshot['combos'][number]
const SHOWN = 4
/** Strategies that go through the steps one after another. */
const ordered = ['fallback', 'fusion']

/** A step starts on the first model its provider lists, if it lists any. */
const firstStep = (s: GatewaySnapshot, provider: string): Step => ({ provider, model: s.providers.find((p) => p.name === provider)?.models[0]?.name ?? '' })

function Edit({ snapshot, combo, fresh, send, onClose }: { snapshot: GatewaySnapshot; combo: Combo; fresh: boolean; send: ReturnType<typeof useChange>['send']; onClose: () => void }) {
  const [draft, setDraft] = useState(combo)
  const [busy, setBusy] = useState(false)
  const providers = snapshot.providers.map((p) => [p.name, p.name] as const)
  const steps = (change: (s: Step[]) => Step[]) => setDraft((d) => ({ ...d, steps: change(d.steps) }))
  const set = (j: number, v: Partial<Step>) => steps((l) => l.map((x, k) => (k === j ? { ...x, ...v } : x)))
  const taken = fresh && snapshot.combos.some((c) => c.name === draft.name.trim())
  const step = (provider: string) => firstStep(snapshot, provider)
  const nameWrong = taken || draft.name.includes('/') ? t('gateway.add.nameTaken') : undefined
  const next = draft.name.trim() && !nameWrong ? withCombo(snapshot, { ...draft, name: draft.name.trim() }) : null
  const save = async () => {
    if (!next) return
    setBusy(true)
    if (await send(next)) onClose()
    else setBusy(false)
  }
  return (
    <Modal title={fresh ? t('gateway.createCombo') : t('gateway.combo.edit', { name: combo.name })} onClose={onClose} className="wide">
      <form className="addform" onSubmit={(e) => { e.preventDefault(); if (next && !busy) void save() }}>
        {fresh && <TextField label={t('gateway.edit.newCombo')} value={draft.name} onChange={(name) => setDraft({ ...draft, name })} error={nameWrong} autoComplete="off" />}
        <Picker label={t('gateway.combo.strategy')} value={draft.strategy} options={strategies.map((s) => [s, t(`gateway.strategy.${s}`)] as const)} onChange={(strategy) => setDraft({ ...draft, strategy })} />
        <p className="m">{t(draft.strategy === 'fusion' ? 'gateway.edit.fusion' : `gateway.combo.what.${draft.strategy as 'fallback'}`)}</p>
        <ol className="gwsteps">
          {draft.steps.map((s, j) => {
            const models = snapshot.providers.find((p) => p.name === s.provider)?.models ?? []
            const names = models.map((m) => m.name)
            if (s.model && names.length && !names.includes(s.model)) names.push(s.model)
            return (
              <li key={j}>
                <span className="m num">{j + 1}</span>
                <Picker hideLabel label={t('gateway.edit.stepProvider', { name: draft.name, n: j + 1 })} value={s.provider} options={providers} onChange={(provider) => set(j, step(provider))} />
                {names.length
                  ? <Picker hideLabel label={t('gateway.edit.stepModel', { name: draft.name, n: j + 1 })} value={s.model} options={names.map((n) => [n, n] as const)} onChange={(model) => set(j, { model })} />
                  : <TextField label={t('gateway.edit.stepModel', { name: draft.name, n: j + 1 })} value={s.model} onChange={(model) => set(j, { model })} autoComplete="off" />}
                <Button type="button" className="icon" disabled={j === 0} aria-label={t('gateway.edit.up', { name: draft.name, n: j + 1 })} onClick={() => steps((l) => l.map((x, k) => (k === j - 1 ? l[j] : k === j ? l[j - 1] : x)))}><Icon name="up" size={16} /></Button>
                <Button type="button" className="icon" disabled={draft.steps.length === 1} aria-label={t('gateway.edit.remove', { name: draft.name, n: j + 1 })} onClick={() => steps((l) => l.filter((_, k) => k !== j))}><Icon name="x" size={16} /></Button>
              </li>
            )
          })}
        </ol>
        <Button type="button" className="btn small" onClick={() => steps((l) => [...l, step(snapshot.providers[0]?.name ?? '')])}><Icon name="plus" size={14} />{t('gateway.edit.addStep')}</Button>
        <div className="row end">
          <Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" className="primary" disabled={!next || busy}>{t('gateway.edit.sign')}</Button>
        </div>
      </form>
    </Modal>
  )
}

export function Combos(props: Gateway) {
  const { snapshot } = props
  const { send, can } = useChange(props)
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<{ combo: Combo; fresh: boolean } | null>(null)
  const [removing, setRemoving] = useState('')
  const rows = snapshot.combos.filter((c) => c.name.toLowerCase().includes(search.trim().toLowerCase()))
  const copy = (name: string) => navigator.clipboard.writeText(name).then(() => toast.success(t('agents.copied')), () => toast.error(t('agents.copyFailed')))
  const empty = (): Combo => ({ name: '', strategy: 'fallback', compact: false, steps: [firstStep(snapshot, snapshot.providers[0]?.name ?? '')] })
  return (
    <>
      <div className="gwbar">
        <SearchBox label={t('gateway.combo.search')} placeholder={t('gateway.combo.search')} value={search} onChange={setSearch} />
        <Button type="button" className="primary" disabled={!can || !snapshot.providers.length} onClick={() => setEditing({ combo: empty(), fresh: true })}><Icon name="plus" size={14} />{t('gateway.createCombo')}</Button>
      </div>
      <Card title={t('gateway.combos')}>
        {!rows.length ? <Empty>{t(snapshot.combos.length ? 'gateway.cards.noMatch' : 'gateway.noCombos')}</Empty> : (
          <ul className="list gwcombos">
            {rows.map((c) => {
              const strategy = strategies.find((x) => x === c.strategy)
              return (
                <li key={c.name}>
                  <div>
                    <p className="row"><strong className="gwmono">{c.name}</strong><Button type="button" className="icon" aria-label={t('gateway.combo.copy', { name: c.name })} onClick={() => { void copy(c.name) }}><Icon name="copy" size={14} /></Button></p>
                    {strategy && <p className="m">{t(`gateway.combo.what.${strategy}`)}</p>}
                    <ol className="gwflow" data-order={ordered.includes(c.strategy) || undefined}>
                      {c.steps.slice(0, SHOWN).map((s, i) => {
                        const p = snapshot.providers.find((x) => x.name === s.provider)
                        return <li key={i} className={p?.disabled ? 'dim' : undefined}><ProviderMark preset={p && presetOf(p)?.id} name={s.provider} size={14} /><span className="gwmono">{s.provider}/{s.model}</span>{p?.disabled && <span className="m">{t('gateway.off')}</span>}</li>
                      })}
                      {c.steps.length > SHOWN && <li className="m">{t('gateway.combo.more', { count: c.steps.length - SHOWN })}</li>}
                    </ol>
                  </div>
                  <Locked off={!can}><Picker hideLabel label={t('gateway.edit.strategy', { name: c.name })} value={c.strategy} options={strategies.map((s) => [s, t(`gateway.strategy.${s}`)] as const)}
                    onChange={(strategy) => {
                      const next = withCombo(snapshot, { ...c, strategy })
                      if (next) void send(next)
                      else if (next === null) toast.info(t('gateway.edit.fusion'))
                    }} /></Locked>
                  <div className="row">
                    <Button type="button" className="btn small" disabled={!can} aria-label={t('gateway.combo.edit', { name: c.name })} onClick={() => setEditing({ combo: { ...c, steps: c.steps.map((s) => ({ ...s })) }, fresh: false })}>{t('gateway.combo.editShort')}</Button>
                    {removable(snapshot, c.name) && <Button type="button" className="btn small danger" disabled={!can} aria-label={t('gateway.combo.remove', { name: c.name })} onClick={() => setRemoving(c.name)}>{t('gateway.add.remove')}</Button>}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </Card>
      {editing && <Edit snapshot={snapshot} combo={editing.combo} fresh={editing.fresh} send={send} onClose={() => setEditing(null)} />}
      {removing && <Confirm title={t('gateway.combo.remove', { name: removing })} text={t('gateway.combo.removeText')} action={t('gateway.add.remove')} onClose={() => setRemoving('')} onYes={() => { void send(withoutCombo(snapshot, removing)) }} />}
    </>
  )
}
