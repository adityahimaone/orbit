// One provider: where it is, its keys, and its models.
import { useState } from 'react'
import { without, withSwitch } from '../../gateway'
import { presetOf } from '../../gateway-catalog'
import { dateTime } from '../../format'
import { locale, t } from '../../i18n'
import { Button } from '../../ui/button'
import { TextField } from '../../ui/form'
import { Icon } from '../../ui/icons'
import { Card, Confirm, Empty, Modal, Status } from '../../ui/kit'
import { NavLink } from '../../ui/link'
import { Toggle } from '../../ui/switch'
import { AddKey, Check } from './adding'
import { type Gateway, useChange } from './change'
import { ProviderMark } from './mark'
import { tokens } from './money'

const money = (v: number, currency = 'USD') => new Intl.NumberFormat(locale(), { style: 'currency', currency }).format(v)
const families: Record<string, string> = { chat: 'OpenAI Chat', messages: 'Anthropic Messages', responses: 'OpenAI Responses' }

export function Provider(props: Gateway & { name: string; go: (to: string) => void }) {
  const { snapshot, reported, now, live, name, go } = props
  const { send, can, sealing } = useChange(props)
  const [adding, setAdding] = useState(false)
  const [checking, setChecking] = useState(false)
  const [removing, setRemoving] = useState<{ label?: string } | null>(null)
  const [model, setModel] = useState<{ name: string; in: string; out: string; context: string } | null>(null)
  const p = snapshot.providers.find((x) => x.name === name)
  const back = <p className="gwback"><NavLink to="/gateway/providers" go={go}><Icon name="left" size={16} />{t('gateway.cards.back')}</NavLink></p>
  if (!p) return <>{back}<Card><Empty>{t('gateway.cards.gone')}</Empty></Card></>

  const preset = presetOf(p)
  const added = snapshot.overrides.providers?.[p.name]
  const mine = added?.keys ?? []
  const labels = p.key_labels ?? []
  /** The gateway has to know the provider, which takes some seconds after it was added. */
  const testable = can && reported.providers.some((x) => x.name === p.name)
  const resting = live ? snapshot.cooling.filter((c) => c.provider === p.name && c.until > now) : []
  const balances = live ? (snapshot.balances ?? []).filter((b) => b.provider === p.name) : []
  const toggle = (on: boolean) => {
    const next = withSwitch(snapshot, p.name, on)
    if (next) void send(next)
  }
  /** Only a provider made here has its models here; a price is optional and in USD per million tokens. */
  const setModels = (models: NonNullable<NonNullable<typeof added>['models']>) => send({
    ...snapshot.overrides, providers: { ...snapshot.overrides.providers, [p.name]: { ...added!, models } },
  })
  const price = (v: string) => (v.trim() ? Number(v) : undefined)
  const whole = (v: string) => (v.trim() ? Math.floor(Number(v)) : undefined)
  const modelReady = !!model?.name.trim() && !(p.models ?? []).some((m) => m.name === model!.name.trim())
    && [model!.in, model!.out, model!.context].every((v) => !v.trim() || Number(v) >= 0)

  return (
    <>
      {back}
      <header className="gwhead">
        <ProviderMark preset={preset?.id} name={p.name} size={32} />
        <div>
          <h2>{p.name}</h2>
          <p className="m">{t('gateway.keyCount', { count: p.keys })}{preset && ` · ${preset.name}`}</p>
        </div>
        <Status s={p.disabled ? 'off' : !live ? 'unknown' : resting.length ? 'warn' : 'ok'} label={p.disabled ? t('gateway.off') : !live ? undefined : resting.length ? t('gateway.resting') : t('gateway.ready')} />
        <Toggle label={t('gateway.edit.on', { name: p.name })} checked={!p.disabled} disabled={!can} onChange={toggle} />
      </header>

      <Card title={t('gateway.cards.details')} actions={p.web ? <Button type="button" className="btn small danger" aria-label={t('gateway.add.removeProvider', { name: p.name })} disabled={!can} onClick={() => setRemoving({})}>{t('gateway.add.remove')}</Button> : undefined}>
        <ul className="list">
          {Object.entries(p.endpoints ?? {}).map(([f, url]) => <li key={f}><div><p>{families[f] ?? f}</p><p className="m gwmono">{url}</p></div></li>)}
          <li>
            <div><p>{t('gateway.cards.origin')}</p><p className="m">{t(p.web ? 'gateway.cards.fromOrbit' : 'gateway.cards.fromConfig')}{p.may_train && ` · ${t('gateway.mayTrain')}`}</p></div>
          </li>
        </ul>
      </Card>

      <Card title={t('gateway.cards.connections')} note={t('gateway.cards.turns')}
        actions={snapshot.seal_key && p.endpoints ? <Button type="button" className="primary" disabled={!sealing} onClick={() => setAdding(true)}><Icon name="plus" size={14} />{t('gateway.add.addKey')}</Button> : undefined}>
        {!labels.length && !p.keys ? <Empty>{t('gateway.cards.none')}</Empty> : (
          <ul className="list gwconn">
            {(labels.length ? labels : ['']).map((label, i) => {
              const rest = resting.filter((c) => c.key === label || c.key === '')
              const balance = balances.find((b) => b.key === label)
              const removable = mine.some((k) => k.label === label) && (!p.web || mine.length > 1)
              return (
                <li key={label || i}>
                  <Icon name="key" size={16} />
                  <div>
                    <p>{label || t('gateway.keyCount', { count: p.keys })}</p>
                    <p className="m">
                      <Status s={p.disabled ? 'off' : !live ? 'unknown' : rest.length ? 'warn' : 'ok'} label={p.disabled ? t('gateway.off') : !live ? undefined : rest.length ? t('gateway.resting') : t('gateway.ready')} />
                      {rest.map((c) => ` · ${t(`gateway.reason.${c.reason.replaceAll(' ', '_') as 'key_rejected'}`)}${c.model ? ` (${c.model})` : ''}, ${t('gateway.until', { time: dateTime(c.until) })}`)}
                      {balance && ` · ${t('gateway.cards.left', { value: money(balance.remaining, balance.currency) })}`}
                    </p>
                  </div>
                  {removable && <Button type="button" className="btn small danger" disabled={!can} aria-label={t('gateway.add.removeKey', { key: label, name: p.name })} onClick={() => setRemoving({ label })}>{t('gateway.add.remove')}</Button>}
                </li>
              )
            })}
          </ul>
        )}
      </Card>

      <Card title={t('gateway.cards.models')} note={t(p.web || added?.models ? 'gateway.cards.modelsNote' : 'gateway.cards.modelsConfig')}
        actions={(p.web && added) || snapshot.checks ? <>
          {p.web && added && <Button type="button" className="btn small" disabled={!can} onClick={() => setModel({ name: '', in: '', out: '', context: '' })}><Icon name="plus" size={14} />{t('gateway.cards.addModel')}</Button>}
          {snapshot.checks && <Button type="button" className="btn small" disabled={!testable} onClick={() => setChecking(true)}>{t('gateway.check.open')}</Button>}
        </> : undefined}>
        {!p.models?.length ? <Empty>{t(snapshot.checks ? 'gateway.check.empty' : 'gateway.cards.noModels')}</Empty> : (
          <ul className="list">
            {p.models.map((m) => (
              <li key={m.name}>
                <div><p className="gwmono">{p.name}/{m.name}</p><p className="m">{m.price_in !== undefined && m.price_out !== undefined ? t('gateway.price', { in: money(m.price_in), out: money(m.price_out) }) : t('gateway.check.noPrice')}{m.context ? ` · ${t('gateway.check.context', { n: tokens(m.context) })}` : ''}</p></div>
                {p.web && added && <Button type="button" className="btn small" disabled={!can} aria-label={t('gateway.cards.removeModel', { name: m.name })} onClick={() => { void setModels((added.models ?? []).filter((x) => x.name !== m.name)) }}>{t('gateway.add.remove')}</Button>}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {model && added && (
        <Modal title={t('gateway.cards.addModel')} onClose={() => setModel(null)}>
          <form className="addform" onSubmit={(e) => { e.preventDefault(); if (modelReady && can) void setModels([...(added.models ?? []), { name: model.name.trim(), price_in: price(model.in), price_out: price(model.out), ...(snapshot.checks && { context: whole(model.context) }) }]).then((ok) => { if (ok) setModel(null) }) }}>
            <TextField label={t('gateway.cards.modelId')} value={model.name} onChange={(v) => setModel({ ...model, name: v })} autoComplete="off" autoFocus />
            <div className="gwtwo">
              <TextField label={t('gateway.cards.priceIn')} inputMode="decimal" value={model.in} onChange={(v) => setModel({ ...model, in: v })} />
              <TextField label={t('gateway.cards.priceOut')} inputMode="decimal" value={model.out} onChange={(v) => setModel({ ...model, out: v })} />
            </div>
            {snapshot.checks && <TextField label={t('gateway.cards.context')} hint={t('gateway.cards.contextHint')} inputMode="numeric" value={model.context} onChange={(v) => setModel({ ...model, context: v })} />}
            <div className="row end">
              <Button type="button" className="btn" onClick={() => setModel(null)}>{t('common.cancel')}</Button>
              <Button type="submit" className="primary" disabled={!modelReady || !can}>{t('gateway.edit.sign')}</Button>
            </div>
          </form>
        </Modal>
      )}
      {checking && <Check snapshot={snapshot} provider={p.name} can={can} send={send} onClose={() => setChecking(false)} />}
      {adding && <AddKey snapshot={snapshot} send={send} start={{ provider: p.name }} onClose={() => setAdding(false)} />}
      {removing && <Confirm
        title={removing.label === undefined ? t('gateway.add.removeProvider', { name: p.name }) : t('gateway.add.removeKey', { key: removing.label, name: p.name })}
        text={removing.label === undefined ? t('gateway.add.removeProviderText') : t('gateway.add.removeKeyText')}
        action={t('gateway.add.remove')} onClose={() => setRemoving(null)}
        onYes={() => { void send(without(snapshot, p.name, removing.label)).then((ok) => { if (ok && removing.label === undefined) go('/gateway/providers') }) }} />}
    </>
  )
}
