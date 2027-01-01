// What an agent asked to change. The owner reads it, types any provider key here, and signs all of
// it with one passkey.
import { useState } from 'react'
import { act } from '../actions'
import { api } from '../api'
import { type Change, changeText, type GatewaySnapshot, type Sealed, settling } from '../gateway'
import { apply, type Asked, needsKey, strange } from '../gateway-requests'
import { t } from '../i18n'
import { seal } from '../seal'
import { Button } from '../ui/button'
import { Option } from '../ui/checkbox'
import { SecretField } from '../ui/form'
import { Card } from '../ui/kit'
import { Copy } from './Copy'
import { newKey, sign } from './passkeySign'

type Props = { asked: Asked[]; snapshot: GatewaySnapshot; control: { keys: string[]; last: Change | null }; now: number; live: boolean }

/** What one request would do, in the reader's language. */
function words({ op }: Asked) {
  switch (op.op) {
    case 'add_provider': return { title: t('gateway.ask.add_provider', { name: op.name, label: op.label }), detail: [...new Set(Object.values(op.endpoints))].join(', ') }
    case 'add_key': return { title: t('gateway.ask.add_key', { name: op.provider, label: op.label }) }
    case 'remove_key': return { title: t('gateway.ask.remove_key', { name: op.provider, label: op.label }) }
    case 'remove_provider': return { title: t('gateway.ask.remove_provider', { name: op.provider }) }
    case 'set_provider': return { title: t(op.disabled ? 'gateway.ask.provider_off' : 'gateway.ask.provider_on', { name: op.provider }) }
    case 'set_combo': return { title: t('gateway.ask.set_combo', { name: op.name }), detail: `${t(`gateway.strategy.${op.strategy as 'fallback'}`)}: ${op.steps.map((s) => `${s.provider}/${s.model}`).join(', ')}${op.compact ? ` · ${t('gateway.saver.title')}` : ''}` }
    case 'remove_combo': return { title: t('gateway.ask.remove_combo', { name: op.name }) }
    case 'create_agent_key': return { title: t('gateway.ask.create_agent_key', { name: op.name }) }
    case 'revoke_agent_key': return { title: t('gateway.ask.revoke_agent_key', { name: op.name }) }
    case 'set_agent_key': return {
      title: t('gateway.ask.set_agent_key', { name: op.name }),
      detail: [
        op.disabled === undefined ? '' : t(op.disabled ? 'gateway.off' : 'gateway.active'),
        op.daily_budget_usd === undefined ? '' : `${t('gateway.budgetShort')}: ${op.daily_budget_usd}`,
        op.requests_per_minute === undefined ? '' : `${t('gateway.rpmShort')}: ${op.requests_per_minute}`,
      ].filter(Boolean).join(' · '),
    }
  }
}

export function GatewayRequests({ asked, snapshot, control, now, live }: Props) {
  const [skipped, setSkipped] = useState<string[]>([])
  const [secrets, setSecrets] = useState<Record<string, string>>({})
  const [fresh, setFresh] = useState<{ name: string; key: string }[]>([])
  const [busy, setBusy] = useState(false)
  const chosen = asked.filter((a) => !skipped.includes(a.id))
  // A request without its key yet still counts, so that a combo can use the provider above it.
  const planned = apply(snapshot, chosen)
  const ready = chosen.filter((a) => !planned.problems[a.id] && (!needsKey(a.op) || secrets[a.id]?.trim()))
  // Checked again on what is really sent: leaving one out can take the ground from under another.
  const sending = apply(snapshot, ready)
  const send = ready.filter((a) => !sending.problems[a.id])
  const can = live && !!snapshot.gateway_id && !settling(snapshot, control.last)

  const save = async () => {
    setBusy(true)
    const made: { name: string; key: string }[] = []
    const ok = await act(async () => {
      const sealed: Record<string, Sealed> = {}, hashes: Record<string, string> = {}
      for (const a of send) {
        const to = sending.targets[a.id]
        if (to) sealed[a.id] = { label: to.label, sealed: await seal(snapshot.seal_key!, to.provider, to.endpoints, secrets[a.id]) }
        if (a.op.op === 'create_agent_key') {
          const k = await newKey()
          hashes[a.id] = k.hash
          made.push({ name: a.op.name, key: k.key })
        }
      }
      const text = changeText(Math.max(now, (snapshot.overrides.at ?? 0) + 1), apply(snapshot, send, sealed, hashes).overrides)
      await api('/api/m/gateway/change', 'POST', { gateway_id: snapshot.gateway_id, text, proof: await sign(snapshot.gateway_id, control.keys, text), requests: send.map((a) => a.id) })
    }, t('gateway.edit.sent'))
    if (ok) {
      setFresh((l) => [...l, ...made])
      setSecrets({})
    }
    setBusy(false)
  }

  return (
    <>
      {asked.length > 0 && (
        <Card title={t('gateway.ask.title')} note={t('gateway.ask.note')}>
          <ul className="list">
            {asked.map((a) => {
              const { title, detail } = words(a)
              const problem = planned.problems[a.id]
              const off = skipped.includes(a.id)
              return (
                <li key={a.id}>
                  <div>
                    <p><strong>{title}</strong></p>
                    {detail && <p className="m">{detail}</p>}
                    <p className="m">{t('gateway.ask.from', { name: a.agent })}</p>
                    {a.op.op === 'add_provider' && strange(a.op.endpoints) && <p className="wrong" role="alert">{t('gateway.ask.strange')}</p>}
                    {problem && <p className="wrong">{t(`gateway.ask.problem.${problem}`)}</p>}
                    {needsKey(a.op) && !off && !problem && <SecretField label={t('gateway.add.key')} value={secrets[a.id] ?? ''} onChange={(v) => setSecrets((s) => ({ ...s, [a.id]: v }))} />}
                  </div>
                  <div className="row">
                    <Option label={t('gateway.ask.take', { name: title })} checked={!off && !problem} disabled={!!problem} onChange={(on) => setSkipped((l) => (on ? l.filter((x) => x !== a.id) : [...l, a.id]))}>{t('gateway.ask.include')}</Option>
                    <Button type="button" className="btn small" aria-label={t('gateway.ask.dismissOne', { name: title })} onClick={() => { void act(() => api('/api/m/gateway/requests/dismiss', 'POST', { ids: [a.id] })) }}>{t('gateway.ask.dismiss')}</Button>
                  </div>
                </li>
              )
            })}
          </ul>
          <div className="toolbar">
            <Button type="button" className="btn" disabled={!can || busy || !send.length} onClick={() => { void save() }}>{t('gateway.ask.sign', { count: send.length })}</Button>
            {!can && <p className="m" role="status">{t('gateway.ask.wait')}</p>}
          </div>
        </Card>
      )}
      {fresh.length > 0 && (
        <Card title={t('gateway.edit.fresh')} note={t('gateway.edit.freshNote')} actions={<Button type="button" className="btn small" onClick={() => setFresh([])}>{t('gateway.edit.saved')}</Button>}>
          <div className="pad linksetup">{fresh.map((k) => <Copy key={k.name} label={k.name} text={k.key} />)}</div>
        </Card>
      )}
    </>
  )
}
