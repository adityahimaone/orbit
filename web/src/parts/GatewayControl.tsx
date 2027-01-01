// Changing the gateway's settings from Orbit. A passkey signs exactly what is sent, and the
// gateway checks it again, so only a command on its machine can allow any of this.
import { useState } from 'react'
import { type Draft, draftOf, overridesFrom } from '../gateway'
import { locale, t } from '../i18n'
import { Button } from '../ui/button'
import { Check, Option } from '../ui/checkbox'
import { TextField } from '../ui/form'
import { Card, Confirm, Empty, Locked, Status } from '../ui/kit'
import { Copy } from './Copy'
import { type Gateway, LastChange, Setup, useChange } from './gateway/change'
import { newKey } from './passkeySign'

type Fresh = { name: string; key: string }

type Part = 'keys' | 'saver'
/** Each page edits its own part; what is signed is always the whole of what Orbit changed. */
type Props = Gateway & { part: Part }

const usd = (v: number) => new Intl.NumberFormat(locale(), { style: 'currency', currency: 'USD' }).format(v)

/** One list for reading and for changing: the controls are there but locked until Orbit may change them. */
function Editor({ part, snapshot, control, now, live, onSent }: Props & { onSent: (keys: Fresh[]) => void }) {
  const [draft, setDraft] = useState(() => draftOf(snapshot))
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [keyName, setKeyName] = useState('')
  const [plain, setPlain] = useState<Fresh[]>([])
  const [revoking, setRevoking] = useState('')
  const { send, can, waiting } = useChange({ snapshot, control, now, live })
  const mine = snapshot.overrides.keys ?? {}
  const keyTaken = draft.agents.some((a) => a.name === keyName.trim()) || draft.made.some((k) => k.name === keyName.trim())
  const create = async () => {
    const made = await newKey(), label = keyName.trim()
    setDraft((d) => ({ ...d, made: [...d.made, { name: label, hash: made.hash }] }))
    setPlain((l) => [...l, { name: label, key: made.key }])
    setKeyName('')
  }
  const next = overridesFrom(snapshot, draft)
  const set = <K extends 'agents' | 'combos'>(of: K, i: number, value: Partial<Draft[K][number]>) =>
    setDraft((d) => ({ ...d, [of]: d[of].map((x, j) => (j === i ? { ...x, ...value } : x)) }))

  const save = async () => {
    if (!next) return
    setBusy(true)
    const ok = await send(next)
    // Only now: a key that was never sent would not work.
    if (ok) onSent(plain)
    setBusy(false)
  }

  const bar = live && !!snapshot.gateway_id && (
    <div className="toolbar">
      <Button type="button" className="btn" disabled={!next || busy || waiting} onClick={() => { void save() }}>{t('gateway.edit.sign')}</Button>
      <Button type="button" className="btn small" disabled={next === false} onClick={() => { setDraft(draftOf(snapshot)); setPlain([]) }}>{t('gateway.edit.reset')}</Button>
      {next === null ? <p className="m" role="alert">{t('gateway.edit.fix')}</p> : <LastChange snapshot={snapshot} control={control} now={now} live={live} />}
    </div>
  )

  if (part === 'saver') {
    return (
      <Card title={t('gateway.saver.title')} note={t('gateway.saver.note')}>
        {!draft.combos.length ? <Empty>{t('gateway.noCombos')}</Empty> : (
          <Locked off={!can}>
            <ul className="list">
              {draft.combos.map((c, i) => (
                <li key={c.name}>
                  <div><p>{c.name}</p><p className="m">{c.steps.map((s) => `${s.provider}/${s.model}`).join(', ')}</p></div>
                  <Check label={t('gateway.saver.on', { name: c.name })} checked={c.compact} onChange={(compact) => set('combos', i, { compact })} />
                </li>
              ))}
            </ul>
          </Locked>
        )}
        {bar}
      </Card>
    )
  }

  return (
    <Card title={t('gateway.apiKeys')} note={t('gateway.apiKeysNote')}>
      <Locked off={!can}>
        <div className="toolbar">
          <TextField label={t('gateway.edit.newKey')} value={keyName} onChange={setKeyName} />
          <Button type="button" className="btn small" disabled={!keyName.trim() || keyTaken} onClick={() => { void create() }}>{t('gateway.create')}</Button>
          {draft.made.length > 0 && <p className="m">{t('gateway.edit.toMake', { list: draft.made.map((k) => k.name).join(', ') })}</p>}
        </div>
        <ul className="list">
          {draft.agents.map((a, i) => {
            const k = snapshot.agent_keys.find((x) => x.name === a.name)!
            const over = live && k.daily_budget_usd > 0 && k.spent_today_usd >= k.daily_budget_usd
            const gone = draft.revoked.includes(a.name)
            return (
              <li key={a.name}>
                <div>
                  <p><strong>{a.name}</strong></p>
                  <p className="m">{k.daily_budget_usd > 0 ? t('gateway.spent', { spent: usd(k.spent_today_usd), budget: usd(k.daily_budget_usd) }) : t('gateway.spentFree', { spent: usd(k.spent_today_usd) })}</p>
                  <div className="row">
                    <TextField label={t('gateway.budgetShort')} aria-label={t('gateway.edit.budget', { name: a.name })} inputMode="decimal" value={a.budget} onChange={(budget) => set('agents', i, { budget })} />
                    <TextField label={t('gateway.rpmShort')} aria-label={t('gateway.edit.rpm', { name: a.name })} inputMode="numeric" value={a.rpm} onChange={(rpm) => set('agents', i, { rpm })} />
                  </div>
                </div>
                <div className="row">
                  {(k.disabled || over) && <Status s={k.disabled ? 'off' : 'warn'} label={t(k.disabled ? 'gateway.off' : 'gateway.over')} />}
                  <Option label={t('gateway.edit.on', { name: a.name })} checked={!a.disabled} onChange={(on) => set('agents', i, { disabled: !on })}>{t('gateway.active')}</Option>
                  {a.name in mine && <Button type="button" className={gone ? 'btn small' : 'btn small danger'} onClick={() => (gone ? setDraft((d) => ({ ...d, revoked: d.revoked.filter((n) => n !== a.name) })) : setRevoking(a.name))}>{t(gone ? 'gateway.edit.keep' : 'gateway.edit.revoke', { name: a.name })}</Button>}
                </div>
              </li>
            )
          })}
        </ul>
      </Locked>
      {bar}
      {revoking && <Confirm title={t('gateway.edit.revokeTitle', { name: revoking })} text={t('gateway.edit.revokeText')} action={t('gateway.edit.revoke', { name: revoking })} onClose={() => setRevoking('')} onYes={() => setDraft((d) => ({ ...d, revoked: [...d.revoked, revoking] }))} />}
    </Card>
  )
}

export function GatewayControl(props: Props) {
  // Kept here, so that a new report does not take a new key off the screen.
  const [fresh, setFresh] = useState<Fresh[]>([])
  // A new report of other settings starts the form again, a report of the same ones does not.
  return (
    <>
      <Editor key={`${props.part} ${JSON.stringify(draftOf(props.snapshot))}`} {...props} onSent={(keys) => setFresh((l) => [...l, ...keys])} />
      {fresh.length > 0 && (
        <Card title={t('gateway.edit.fresh')} note={t('gateway.edit.freshNote')} actions={<Button type="button" className="btn small" onClick={() => setFresh([])}>{t('gateway.edit.saved')}</Button>}>
          <div className="pad linksetup">{fresh.map((k) => <Copy key={k.name} label={k.name} text={k.key} />)}</div>
        </Card>
      )}
      <Setup snapshot={props.snapshot} />
    </>
  )
}
