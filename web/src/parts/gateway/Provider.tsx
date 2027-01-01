// One provider: where it is, its keys, and its models.
import { useState } from 'react'
import { draftOf, overridesFrom, without } from '../../gateway'
import { presetOf } from '../../gateway-catalog'
import { dateTime } from '../../format'
import { locale, t } from '../../i18n'
import { Button } from '../../ui/button'
import { Option } from '../../ui/checkbox'
import { TextField } from '../../ui/form'
import { Icon } from '../../ui/icons'
import { Card, Confirm, Empty, Status } from '../../ui/kit'
import { NavLink } from '../../ui/link'
import { AddKey } from '../GatewayProviders'
import { type Gateway, LastChange, useChange } from './change'
import { ProviderMark } from './mark'

const money = (v: number, currency = 'USD') => new Intl.NumberFormat(locale(), { style: 'currency', currency }).format(v)
const families: Record<string, string> = { chat: 'OpenAI Chat', messages: 'Anthropic Messages', responses: 'OpenAI Responses' }

export function Provider(props: Gateway & { name: string; go: (to: string) => void }) {
  const { snapshot, now, live, name, go } = props
  const { send, can, sealing } = useChange(props)
  const [adding, setAdding] = useState(false)
  const [removing, setRemoving] = useState<{ label?: string } | null>(null)
  const [model, setModel] = useState({ name: '', in: '', out: '' })
  const p = snapshot.providers.find((x) => x.name === name)
  const back = <p className="gwback"><NavLink to="/gateway/providers" go={go}><Icon name="left" size={16} />{t('gateway.cards.back')}</NavLink></p>
  if (!p) return <>{back}<Card><Empty>{t('gateway.cards.gone')}</Empty></Card></>

  const preset = presetOf(p)
  const added = snapshot.overrides.providers?.[p.name]
  const mine = added?.keys ?? []
  const labels = p.key_labels ?? []
  const resting = live ? snapshot.cooling.filter((c) => c.provider === p.name && c.until > now) : []
  const balances = live ? (snapshot.balances ?? []).filter((b) => b.provider === p.name) : []
  const toggle = (on: boolean) => {
    const draft = draftOf(snapshot)
    const next = overridesFrom(snapshot, { ...draft, providers: draft.providers.map((x) => (x.name === p.name ? { ...x, disabled: !on } : x)) })
    if (next) void send(next)
  }
  /** Only a provider made here has its models here; a price is optional and in USD per million tokens. */
  const setModels = (models: NonNullable<NonNullable<typeof added>['models']>) => send({
    ...snapshot.overrides, providers: { ...snapshot.overrides.providers, [p.name]: { ...added!, models } },
  })
  const price = (v: string) => (v.trim() ? Number(v) : undefined)
  const modelReady = !!model.name.trim() && !(p.models ?? []).some((m) => m.name === model.name.trim())
    && [model.in, model.out].every((v) => !v.trim() || Number(v) >= 0)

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
      </header>
      <LastChange {...props} />

      <Card title={t('gateway.cards.details')} actions={p.web ? <Button type="button" className="btn small danger" aria-label={t('gateway.add.removeProvider', { name: p.name })} disabled={!can} onClick={() => setRemoving({})}>{t('gateway.add.remove')}</Button> : undefined}>
        <ul className="list">
          {Object.entries(p.endpoints ?? {}).map(([f, url]) => <li key={f}><div><p>{families[f] ?? f}</p><p className="m gwmono">{url}</p></div></li>)}
          <li>
            <div><p>{t('gateway.cards.use')}</p><p className="m">{t(p.web ? 'gateway.cards.fromOrbit' : 'gateway.cards.fromConfig')}{p.may_train && ` · ${t('gateway.mayTrain')}`}</p></div>
            <Option label={t('gateway.edit.on', { name: p.name })} checked={!p.disabled} disabled={!can} onChange={toggle}>{t('gateway.active')}</Option>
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

      <Card title={t('gateway.cards.models')} note={t(p.web ? 'gateway.cards.modelsNote' : 'gateway.cards.modelsConfig')}>
        {p.web && added && (
          <form className="toolbar gwmodel" onSubmit={(e) => { e.preventDefault(); if (modelReady && can) void setModels([...(added.models ?? []), { name: model.name.trim(), price_in: price(model.in), price_out: price(model.out) }]).then((ok) => { if (ok) setModel({ name: '', in: '', out: '' }) }) }}>
            <TextField label={t('gateway.cards.modelId')} value={model.name} onChange={(v) => setModel({ ...model, name: v })} autoComplete="off" />
            <TextField label={t('gateway.cards.priceIn')} inputMode="decimal" value={model.in} onChange={(v) => setModel({ ...model, in: v })} />
            <TextField label={t('gateway.cards.priceOut')} inputMode="decimal" value={model.out} onChange={(v) => setModel({ ...model, out: v })} />
            <Button type="submit" className="btn small" disabled={!modelReady || !can}>{t('gateway.cards.addModel')}</Button>
          </form>
        )}
        {!p.models?.length ? <Empty>{t('gateway.cards.noModels')}</Empty> : (
          <ul className="list">
            {p.models.map((m) => (
              <li key={m.name}>
                <div><p className="gwmono">{p.name}/{m.name}</p>{m.price_in !== undefined && m.price_out !== undefined && <p className="m">{t('gateway.price', { in: money(m.price_in), out: money(m.price_out) })}</p>}</div>
                {p.web && added && <Button type="button" className="btn small" disabled={!can} aria-label={t('gateway.cards.removeModel', { name: m.name })} onClick={() => { void setModels((added.models ?? []).filter((x) => x.name !== m.name)) }}>{t('gateway.add.remove')}</Button>}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {adding && <AddKey snapshot={snapshot} send={send} start={{ provider: p.name }} onClose={() => setAdding(false)} />}
      {removing && <Confirm
        title={removing.label === undefined ? t('gateway.add.removeProvider', { name: p.name }) : t('gateway.add.removeKey', { key: removing.label, name: p.name })}
        text={removing.label === undefined ? t('gateway.add.removeProviderText') : t('gateway.add.removeKeyText')}
        action={t('gateway.add.remove')} onClose={() => setRemoving(null)}
        onYes={() => { void send(without(snapshot, p.name, removing.label)).then((ok) => { if (ok && removing.label === undefined) go('/gateway/providers') }) }} />}
    </>
  )
}
