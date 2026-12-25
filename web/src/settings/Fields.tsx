import { useEffect, useRef, useState } from 'react'
import { Switch, SwitchThumb } from '@ui-sdk/react/switch'
import { send } from '../actions'
import { t, tx } from '../i18n'
import { check, useLive } from '../live'
import type { Setting } from '../types'
import { Button } from '../ui/button'
import { Card, Confirm, Load, Segmented } from '../ui/kit'
import { Picker } from '../ui/picker'
import { label, loosens, note, show } from './words'

/** More choices than this do not fit next to each other. */
const SIDE_BY_SIDE = 6

type Change = { s: Setting; to: Setting['value'] }

function Control({ s, change }: { s: Setting; change: (c: Change) => void }) {
  if (typeof s.value === 'boolean') return <Switch className="toggle" aria-label={label(s.key)} checked={s.value} onCheckedChange={(on) => change({ s, to: on })}><SwitchThumb /></Switch>
  const props = { label: label(s.key), value: String(s.value), options: s.options.map((o) => [String(o), show(o, s.unit)] as const), onChange: (v: string) => change({ s, to: s.options.find((o) => String(o) === v)! }) }
  return s.options.length > SIDE_BY_SIDE ? <Picker {...props} hideLabel /> : <Segmented {...props} />
}

function Row({ s, hit, change }: { s: Setting; hit: boolean; change: (c: Change) => void }) {
  const row = useRef<HTMLLIElement>(null)
  useEffect(() => { if (hit) row.current?.scrollIntoView({ block: 'center' }) }, [hit])
  const standard = show(s.default, s.unit)
  return (
    <li ref={row} className={hit ? 'hit' : undefined}>
      <div>
        <strong>{label(s.key)}</strong>
        <p className="m">{note(s.key)}</p>
        {s.ignored
          ? <p className="err">{t('settings.ignored')} <Button type="button" className="textlink" onClick={() => change({ s, to: s.default })}>{t('settings.forget')}</Button></p>
          : s.value !== s.default && <p className="m">{t('settings.changed')} <Button type="button" className="textlink" onClick={() => change({ s, to: s.default })}>{t('settings.reset', { value: standard })}</Button></p>}
      </div>
      <Control s={s} change={change} />
    </li>
  )
}

/** Every setting whose key starts with this page, drawn from what the server says about it. */
export function Fields({ page, hit }: { page: string; hit?: string }) {
  const q = useLive<Setting[]>('/api/settings')
  const [ask, setAsk] = useState<Change | null>(null)

  const save = async ({ s, to }: Change) => {
    const done = t('settings.saved', { name: label(s.key), value: show(to, s.unit) })
    await (to === s.default ? send(`/api/settings/${s.key}`, 'DELETE', undefined, done) : send('/api/settings', 'PUT', { changes: { [s.key]: to } }, done))
    // The lock times are used by this tab too.
    void check()
  }
  const change = (c: Change) => { if (c.to !== c.s.value || c.s.ignored) { if (loosens(c.s, c.to)) setAsk(c); else void save(c) } }

  // A list of names has a card of its own.
  const mine = (s: Setting) => s.key.startsWith(`${page}.`) && s.max === undefined
  if (q.data && !q.data.some(mine)) return null
  return (
    <Card quiet title={t('settings.title')}>
      <Load q={q}>{(list) => <ul className="list fields">{list.filter(mine).map((s) => <Row key={s.key} s={s} hit={s.key === hit} change={change} />)}</ul>}</Load>
      {ask && (
        <Confirm title={t('settings.loosenTitle', { name: label(ask.s.key), to: show(ask.to, ask.s.unit) })} text={tx(`settings.items.${ask.s.key}.loosen`, t('settings.loosenText', { from: show(ask.s.value, ask.s.unit) }))}
          action={t('settings.loosen')} onClose={() => setAsk(null)} onYes={() => { void save(ask) }} />
      )}
    </Card>
  )
}
