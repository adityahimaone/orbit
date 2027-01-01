// Adding providers and their keys, and bringing them over from 9Router. A key is encrypted for
// the gateway's machine here, and the change that carries it is signed with a passkey.
import { useState } from 'react'
import { type GatewaySnapshot, type Overrides, type ProviderOverride, type Sealed, withAdded } from '../gateway'
import { t } from '../i18n'
import { type Found, type Plan, planImport } from '../ninerouter'
import { presets } from '../providers'
import { type Endpoints, seal } from '../seal'
import { Button } from '../ui/button'
import { Option } from '../ui/checkbox'
import { FilePick } from '../ui/file'
import { SecretField, TextField, Wrong } from '../ui/form'
import { Modal } from '../ui/kit'
import { Picker } from '../ui/picker'

type Send = (o: Overrides) => Promise<boolean>
type Props = { snapshot: GatewaySnapshot; send: Send; onClose: () => void }

const sealed = (s: GatewaySnapshot, provider: string, endpoints: Endpoints, keys: { label: string; secret: string }[]): Promise<Sealed[]> =>
  Promise.all(keys.map(async (k) => ({ label: k.label, sealed: await seal(s.seal_key!, provider, endpoints, k.secret) })))

const EXAMPLE = 'https://…/v1'
const urls = (e: Endpoints) => [...new Set(Object.values(e))].join(', ')

/** A key for a provider that is there, or (without `provider`) a new provider with its first key. */
export function AddKey({ snapshot, send, onClose, provider }: Props & { provider?: string }) {
  const have = snapshot.providers.find((p) => p.name === provider)
  const [preset, setPreset] = useState(presets[0].id)
  const [name, setName] = useState('')
  const [chat, setChat] = useState('')
  const [messages, setMessages] = useState('')
  const [label, setLabel] = useState(have ? '' : 'main')
  const [secret, setSecret] = useState('')
  const [safe, setSafe] = useState(false)
  const [busy, setBusy] = useState(false)
  const chosen = presets.find((p) => p.id === preset)
  // A preset whose name is in use gets a number, so that a second account needs no typing.
  const taken = (n: string) => snapshot.providers.some((p) => p.name === n)
  let free = chosen?.id ?? ''
  for (let i = 2; taken(free); i++) free = `${chosen!.id}-${i}`
  const to = have?.name ?? (name.trim() || free)
  const endpoints: Endpoints = have ? have.endpoints! : chosen ? chosen.endpoints
    : { ...(chat.trim() ? { chat: chat.trim() } : {}), ...(messages.trim() ? { messages: messages.trim() } : {}) }
  const nameWrong = !have && (to.includes('/') || taken(to)) ? t('gateway.add.nameTaken') : undefined
  const urlWrong = !have && Object.values(endpoints).some((u) => !u.startsWith('https://')) ? t('gateway.add.https') : undefined
  const labelWrong = have?.key_labels?.includes(label.trim()) ? t('gateway.add.labelTaken') : undefined
  const ready = to && Object.keys(endpoints).length && label.trim() && secret.trim() && !nameWrong && !urlWrong && !labelWrong

  const save = async () => {
    setBusy(true)
    const keys = await sealed(snapshot, to, endpoints, [{ label: label.trim(), secret }])
    const made: ProviderOverride = have ? { disabled: have.disabled, keys } : {
      disabled: false, endpoints, keys, auth: chosen?.auth, session_header: chosen?.session_header, balance: chosen?.balance, ...(safe ? { may_train: false } : {}),
    }
    if (await send(withAdded(snapshot, { [to]: made }))) onClose()
    else setBusy(false)
  }

  return (
    <Modal title={have ? t('gateway.add.keyFor', { name: have.name }) : t('gateway.add.provider')} onClose={onClose}>
      <form className="addform" onSubmit={(e) => { e.preventDefault(); if (ready && !busy) void save() }}>
        {!have && (
          <>
            <Picker label={t('gateway.add.preset')} value={preset} options={[...presets.map((p) => [p.id, p.name] as const), ['', t('gateway.add.custom')] as const]} onChange={setPreset} />
            <TextField label={t('gateway.add.name')} value={name} onChange={setName} placeholder={free} error={nameWrong} autoComplete="off" />
            {!chosen && (
              <>
                <TextField label={t('gateway.add.chat')} value={chat} onChange={setChat} placeholder={EXAMPLE} error={urlWrong} inputMode="url" />
                <TextField label={t('gateway.add.messages')} value={messages} onChange={setMessages} hint={t('gateway.add.messagesHint')} inputMode="url" />
              </>
            )}
            {chosen && <p className="m">{urls(chosen.endpoints)}</p>}
          </>
        )}
        <TextField label={t('gateway.add.label')} value={label} onChange={setLabel} error={labelWrong} autoComplete="off" />
        <SecretField label={t('gateway.add.key')} value={secret} onChange={setSecret} />
        {!have && <Option label={t('gateway.add.noTraining')} checked={safe} onChange={setSafe} />}
        <p className="m">{t('gateway.add.sealed')}</p>
        <div className="row end">
          <Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" className="primary" disabled={!ready || busy}>{t('gateway.edit.sign')}</Button>
        </div>
      </form>
    </Modal>
  )
}

const MAX_FILE = 8 * 1024 * 1024

export function Import({ snapshot, send, onClose }: Props) {
  const [plan, setPlan] = useState<Plan | null>(null)
  const [off, setOff] = useState<string[]>([])
  const [wrong, setWrong] = useState('')
  const [busy, setBusy] = useState(false)
  const read = async (file: File) => {
    const next = file.size > MAX_FILE ? null : planImport(await file.text(), snapshot)
    setWrong(next ? '' : t('gateway.import.bad'))
    setPlan(next)
    setOff(next ? next.providers.filter((p) => p.work).map((p) => p.name) : [])
  }
  const chosen = plan?.providers.filter((p) => !off.includes(p.name)) ?? []
  // A combo keeps the steps whose provider comes along or is there already.
  const there = new Set([...snapshot.providers.map((p) => p.name), ...chosen.map((p) => p.name)])
  const combos = (plan?.combos ?? []).map((c) => ({ ...c, steps: c.steps.filter((x) => there.has(x.provider)) })).filter((c) => c.steps.length && !off.includes(`combo:${c.name}`))
  const toggle = (id: string) => (on: boolean) => setOff((l) => (on ? l.filter((x) => x !== id) : [...l, id]))

  const save = async () => {
    setBusy(true)
    const providers: Record<string, ProviderOverride> = {}
    for (const p of chosen) {
      const have = snapshot.providers.find((x) => x.name === p.name)
      const keys = await sealed(snapshot, p.name, p.endpoints, p.keys)
      providers[p.name] = have ? { disabled: have.disabled, keys } : { disabled: false, endpoints: p.endpoints, keys, auth: p.auth, session_header: p.session_header, balance: p.balance }
    }
    const made = Object.fromEntries(combos.map((c) => [c.name, { strategy: c.strategy, steps: c.steps.map(({ provider, model }) => ({ provider, model })) }]))
    if (await send(withAdded(snapshot, providers, made))) onClose()
    else setBusy(false)
  }

  const row = (p: Found) => (
    <li key={p.name}>
      <div>
        <p><strong>{p.name}</strong> · {t('gateway.keyCount', { count: p.keys.length })}</p>
        <p className="m">{urls(p.endpoints)}</p>
        {p.work && <p className="m">{t('gateway.import.work')}</p>}
        {p.existing && <p className="m">{t('gateway.import.adds')}</p>}
      </div>
      <Option label={t('gateway.import.take', { name: p.name })} checked={!off.includes(p.name)} onChange={toggle(p.name)}>{t('gateway.import.bring')}</Option>
    </li>
  )

  return (
    <Modal title={t('gateway.import.title')} onClose={onClose} className="wide">
      <p className="m">{t('gateway.import.note')}</p>
      <FilePick label={t('gateway.import.choose')} disabled={busy} onPick={(f) => { void read(f) }} />
      <Wrong id="import-wrong" text={wrong} />
      {plan && (
        <>
          {!plan.providers.length && !plan.combos.length && <p className="m">{t('gateway.import.nothing')}</p>}
          {plan.providers.length > 0 && <ul className="list">{plan.providers.map(row)}</ul>}
          {plan.combos.length > 0 && (
            <>
              <h3>{t('gateway.combos')}</h3>
              <ul className="list">
                {plan.combos.map((c) => {
                  const kept = c.steps.filter((x) => there.has(x.provider))
                  const lost = c.lost + c.steps.length - kept.length
                  return (
                    <li key={c.name}>
                      <div>
                        <p><strong>{c.name}</strong></p>
                        <p className="m">{kept.map((x) => `${x.provider}/${x.model}`).join(', ')}</p>
                        {lost > 0 && <p className="m">{t('gateway.import.lost', { count: lost })}</p>}
                      </div>
                      <Option label={t('gateway.import.take', { name: c.name })} checked={kept.length > 0 && !off.includes(`combo:${c.name}`)} disabled={!kept.length} onChange={toggle(`combo:${c.name}`)}>{t('gateway.import.bring')}</Option>
                    </li>
                  )
                })}
              </ul>
            </>
          )}
          {plan.skipped.length > 0 && (
            <>
              <h3>{t('gateway.import.stays', { count: plan.skipped.length })}</h3>
              <ul className="list">{plan.skipped.map((x) => <li key={`${x.reason} ${x.name}`}><p>{x.name}</p><p className="m">{t(`gateway.import.reason.${x.reason}`)}</p></li>)}</ul>
            </>
          )}
        </>
      )}
      <div className="row end">
        <Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button>
        <Button type="button" className="primary" disabled={busy || (!chosen.length && !combos.length)} onClick={() => { void save() }}>{t('gateway.edit.sign')}</Button>
      </div>
    </Modal>
  )
}
