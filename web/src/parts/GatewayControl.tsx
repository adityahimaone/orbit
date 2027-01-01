// Changing the gateway's settings from Orbit. A passkey signs exactly what is sent, and the
// gateway checks it again, so only a command on its machine can allow any of this.
import { useEffect, useState } from 'react'
import { act } from '../actions'
import { api } from '../api'
import { type Change, challengeText, changeText, type Draft, draftOf, type GatewaySnapshot, type Overrides, overridesFrom, settling, strategies, without } from '../gateway'
import { locale, t } from '../i18n'
import { useLive } from '../live'
import { fingerprint } from '../seal'
import { AddKey, Import } from './GatewayProviders'
import { Button } from '../ui/button'
import { Check, Option } from '../ui/checkbox'
import { TextField } from '../ui/form'
import { Card, Confirm, Empty, Load, Locked, Status } from '../ui/kit'
import { Picker } from '../ui/picker'
import { Copy } from './Copy'

const bytes = (s: string) => new TextEncoder().encode(s)
const digest = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes(s)))
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
const base64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const command = (code: string) => `orbit-gateway manage ${code}`

/** Made here, shown once, and only its hash is sent. */
async function newKey() {
  const key = `ogw_${base64url(crypto.getRandomValues(new Uint8Array(32)))}`
  return { key, hash: hex(await digest(key)) }
}
type Fresh = { name: string; key: string }

/** The challenge is made here from the settings on screen, not taken from the server. */
async function sign(gateway: string, keys: string[], text: string) {
  const challenge = base64url(await digest(challengeText(gateway, hex(await digest(text)))))
  const cred = (await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON({
    challenge, rpId: location.hostname, userVerification: 'required', allowCredentials: keys.map((id) => ({ id, type: 'public-key' })),
  }) })) as PublicKeyCredential
  return cred.toJSON()
}

function Setup() {
  const q = useLive<{ code: string; passkeys: string[] }>('/api/m/gateway/manage-code')
  return (
    <Card title={t('gateway.edit.title')} note={t('gateway.edit.off')}>
      <Load q={q}>
        {({ code, passkeys }) => (
          <div className="pad linksetup">
            <Copy label={t('gateway.edit.command')} text={command(code)} />
            <p className="m">{t('gateway.edit.passkeys', { list: passkeys.join(', ') })}</p>
          </div>
        )}
      </Load>
    </Card>
  )
}

type Part = 'keys' | 'providers' | 'combos' | 'saver'
/** Each page edits its own part; what is signed is always the whole of what Orbit changed. */
type Props = {
  part: Part; snapshot: GatewaySnapshot; control: { keys: string[]; last: Change | null }; now: number
  /** False while the report is old: what it says is then not shown as true now. */
  live: boolean
}

/** A list where the config names the models of the provider, a field where it does not. */
function ModelField({ label, value, models, onChange }: { label: string; value: string; models: { name: string }[]; onChange: (v: string) => void }) {
  if (!models.length) return <TextField label={label} value={value} onChange={onChange} />
  const names = models.map((m) => m.name)
  if (value && !names.includes(value)) names.push(value)
  return <Picker hideLabel label={label} value={value} options={names.map((n) => [n, n] as const)} onChange={onChange} />
}

const usd = (v: number) => new Intl.NumberFormat(locale(), { style: 'currency', currency: 'USD' }).format(v)

/** One list for reading and for changing: the controls are there but locked until Orbit may change them. */
function Editor({ part, snapshot, control, now, live, onSent }: Props & { onSent: (keys: Fresh[]) => void }) {
  const [draft, setDraft] = useState(() => draftOf(snapshot))
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [keyName, setKeyName] = useState('')
  const [plain, setPlain] = useState<Fresh[]>([])
  const [revoking, setRevoking] = useState('')
  const [adding, setAdding] = useState<{ kind: 'key'; provider?: string } | { kind: 'import' } | null>(null)
  const [removing, setRemoving] = useState<{ provider: string; label?: string } | null>(null)
  const [print, setPrint] = useState('')
  useEffect(() => { if (snapshot.seal_key) void fingerprint(snapshot.seal_key).then(setPrint) }, [snapshot.seal_key])
  // One change at a time: a second one would be made without the first.
  const waiting = settling(snapshot, control.last)
  const can = live && !!snapshot.gateway_id && !waiting
  const resting = live ? snapshot.cooling.filter((c) => c.until > now) : []
  const mine = snapshot.overrides.keys ?? {}
  const keyTaken = draft.agents.some((a) => a.name === keyName.trim()) || draft.made.some((k) => k.name === keyName.trim())
  const create = async () => {
    const made = await newKey(), label = keyName.trim()
    setDraft((d) => ({ ...d, made: [...d.made, { name: label, hash: made.hash }] }))
    setPlain((l) => [...l, { name: label, key: made.key }])
    setKeyName('')
  }
  const next = overridesFrom(snapshot, draft)
  const providers = snapshot.providers.map((p) => [p.name, p.name] as const)
  const set = <K extends 'providers' | 'agents' | 'combos'>(of: K, i: number, value: Partial<Draft[K][number]>) =>
    setDraft((d) => ({ ...d, [of]: d[of].map((x, j) => (j === i ? { ...x, ...value } : x)) }))
  const steps = (i: number, change: (s: Draft['combos'][number]['steps']) => Draft['combos'][number]['steps']) => set('combos', i, { steps: change(draft.combos[i].steps) })
  const empty = () => ({ provider: snapshot.providers[0]?.name ?? '', model: '' })
  const taken = draft.combos.some((c) => c.name === name.trim()) || name.includes('/')

  /** The gateway only takes a change signed later than the one before. */
  const send = (o: Overrides) => act(async () => {
    const text = changeText(Math.max(now, (snapshot.overrides.at ?? 0) + 1), o)
    await api('/api/m/gateway/change', 'POST', { gateway_id: snapshot.gateway_id, text, proof: await sign(snapshot.gateway_id, control.keys, text) })
  }, t('gateway.edit.sent'))

  const save = async () => {
    if (!next) return
    setBusy(true)
    const ok = await send(next)
    // Only now: a key that was never sent would not work.
    if (ok) onSent(plain)
    setBusy(false)
  }

  const last = control.last
  const bar = live && !!snapshot.gateway_id && (
    <div className="toolbar">
      <Button type="button" className="btn" disabled={!next || busy || waiting} onClick={() => { void save() }}>{t('gateway.edit.sign')}</Button>
      <Button type="button" className="btn small" disabled={next === false} onClick={() => { setDraft(draftOf(snapshot)); setPlain([]) }}>{t('gateway.edit.reset')}</Button>
      {next === null ? <p className="m" role="alert">{t('gateway.edit.fix')}</p>
        : last && <p className="m" role="status">{last.state === 'refused' ? t('gateway.edit.refused', { reason: t(`gateway.edit.error.${(['proof', 'expired', 'invalid', 'not_stored', 'replaced'].includes(last.error) ? last.error : 'invalid') as 'proof'}`) }) : t(`gateway.edit.${last.state}`)}</p>}
    </div>
  )

  if (part === 'providers') {
    const sealing = can && !!snapshot.seal_key
    const added = snapshot.overrides.providers ?? {}
    return (
      <Card title={t('gateway.providers')} note={snapshot.seal_key ? t('gateway.add.note') : t('gateway.addProvider')}
        actions={snapshot.seal_key ? <div className="row">
          <Button type="button" className="btn small" disabled={!sealing} onClick={() => setAdding({ kind: 'import' })}>{t('gateway.import.open')}</Button>
          <Button type="button" className="btn small" disabled={!sealing} onClick={() => setAdding({ kind: 'key' })}>{t('gateway.add.provider')}</Button>
        </div> : undefined}>
        {!draft.providers.length && <Empty>{t('gateway.add.none')}</Empty>}
        <Locked off={!can}>
          <ul className="tiles">
            {draft.providers.map((d, i) => {
              const p = snapshot.providers.find((x) => x.name === d.name)!
              const down = resting.filter((c) => c.provider === p.name)
              const mineKeys = added[p.name]?.keys ?? []
              return (
                <li key={p.name} className="tile still">
                  <div className="head">
                    <strong>{p.name}</strong>
                    <Check label={t('gateway.edit.on', { name: p.name })} checked={!d.disabled} onChange={(on) => set('providers', i, { disabled: !on })} />
                  </div>
                  <Status s={p.disabled ? 'off' : !live ? 'unknown' : down.length ? 'warn' : 'ok'} label={p.disabled ? t('gateway.off') : !live ? undefined : down.length ? t('gateway.resting') : t('gateway.ready')} />
                  <p className="m">{t('gateway.keyCount', { count: p.keys })} · {t('gateway.models', { count: p.models?.length ?? 0 })} · {p.formats.join(', ')}</p>
                  {p.may_train && <p className="m">{t('gateway.mayTrain')}</p>}
                  {(p.models ?? []).map((m) => <p key={m.name} className="m">{m.name}{m.price_in !== undefined && m.price_out !== undefined && ` · ${t('gateway.price', { in: usd(m.price_in), out: usd(m.price_out) })}`}</p>)}
                  {mineKeys.length > 0 && (
                    <div className="row keychips">
                      {mineKeys.map((k) => (
                        <span key={k.label} className="chip">{k.label}
                          {/* The last key of a provider made here goes with the provider. */}
                          {(!p.web || mineKeys.length > 1) && <Button type="button" className="icon" aria-label={t('gateway.add.removeKey', { key: k.label, name: p.name })} onClick={() => setRemoving({ provider: p.name, label: k.label })}>×</Button>}
                        </span>
                      ))}
                    </div>
                  )}
                  {snapshot.seal_key && p.endpoints && (
                    <div className="row">
                      <Button type="button" className="btn small" aria-label={t('gateway.add.keyFor', { name: p.name })} disabled={!sealing} onClick={() => setAdding({ kind: 'key', provider: p.name })}>{t('gateway.add.addKey')}</Button>
                      {p.web && <Button type="button" className="btn small danger" aria-label={t('gateway.add.removeProvider', { name: p.name })} onClick={() => setRemoving({ provider: p.name })}>{t('gateway.add.remove')}</Button>}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </Locked>
        {print && <p className="pad m">{t('gateway.add.fingerprint', { print })}</p>}
        {bar}
        {adding?.kind === 'key' && <AddKey snapshot={snapshot} send={send} provider={adding.provider} onClose={() => setAdding(null)} />}
        {adding?.kind === 'import' && <Import snapshot={snapshot} send={send} onClose={() => setAdding(null)} />}
        {removing && <Confirm
          title={removing.label === undefined ? t('gateway.add.removeProvider', { name: removing.provider }) : t('gateway.add.removeKey', { key: removing.label, name: removing.provider })}
          text={removing.label === undefined ? t('gateway.add.removeProviderText') : t('gateway.add.removeKeyText')}
          action={t('gateway.add.remove')} onClose={() => setRemoving(null)}
          onYes={() => { void send(without(snapshot, removing.provider, removing.label)) }} />}
      </Card>
    )
  }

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

  if (part === 'combos') {
    return (
      <Card title={t('gateway.combos')}>
        <Locked off={!can}>
          <div className="toolbar">
            <TextField label={t('gateway.edit.newCombo')} value={name} onChange={setName} />
            <Button type="button" className="btn small" disabled={!name.trim() || taken} onClick={() => { setDraft((d) => ({ ...d, combos: [...d.combos, { name: name.trim(), strategy: 'fallback', steps: [empty()], compact: false }] })); setName('') }}>{t('gateway.createCombo')}</Button>
          </div>
          {!draft.combos.length ? <Empty>{t('gateway.noCombos')}</Empty> : (
            <ul className="list">
              {draft.combos.map((c, i) => (
                <li key={c.name}>
                  <div>
                    <p><strong>{c.name}</strong></p>
                    <Picker hideLabel label={t('gateway.edit.strategy', { name: c.name })} value={c.strategy} options={strategies.map((s) => [s, t(`gateway.strategy.${s}`)] as const)} onChange={(strategy) => set('combos', i, { strategy })} />
                    {c.strategy === 'fusion' && <p className="m">{t('gateway.edit.fusion')}</p>}
                    {c.steps.map((s, j) => (
                      <div className="row" key={j}>
                        <Picker hideLabel label={t('gateway.edit.stepProvider', { name: c.name, n: j + 1 })} value={s.provider} options={providers} onChange={(provider) => steps(i, (l) => l.map((x, k) => (k === j ? { ...x, provider } : x)))} />
                        <ModelField label={t('gateway.edit.stepModel', { name: c.name, n: j + 1 })} value={s.model} models={snapshot.providers.find((p) => p.name === s.provider)?.models ?? []} onChange={(model) => steps(i, (l) => l.map((x, k) => (k === j ? { ...x, model } : x)))} />
                        <Button type="button" className="btn small" disabled={j === 0} aria-label={t('gateway.edit.up', { name: c.name, n: j + 1 })} onClick={() => steps(i, (l) => l.map((x, k) => (k === j - 1 ? l[j] : k === j ? l[j - 1] : x)))}>↑</Button>
                        <Button type="button" className="btn small" disabled={c.steps.length === 1} aria-label={t('gateway.edit.remove', { name: c.name, n: j + 1 })} onClick={() => steps(i, (l) => l.filter((_, k) => k !== j))}>×</Button>
                      </div>
                    ))}
                    <Button type="button" className="btn small" aria-label={t('gateway.edit.addStepTo', { name: c.name })} onClick={() => steps(i, (l) => [...l, empty()])}>{t('gateway.edit.addStep')}</Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Locked>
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
      {!props.snapshot.gateway_id && <Setup />}
    </>
  )
}
