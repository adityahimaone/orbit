import { useEffect, useRef, useState } from 'react'
import { send } from '../actions'
import { t } from '../i18n'
import { check, useLive } from '../live'
import type { Setting } from '../types'
import { Button } from '../ui/button'
import { Card, Confirm, Load, Segmented } from '../ui/kit'
import { label, loosens, note, show } from './words'

type Change = { s: Setting; to: Setting['value'] }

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
      <Segmented label={label(s.key)} value={String(s.value)} options={s.options.map((o) => [String(o), show(o, s.unit)] as const)} onChange={(v) => change({ s, to: s.options.find((o) => String(o) === v)! })} />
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

  if (q.data && !q.data.some((s) => s.key.startsWith(`${page}.`))) return null
  return (
    <Card quiet title={t('settings.title')}>
      <Load q={q}>{(list) => <ul className="list fields">{list.filter((s) => s.key.startsWith(`${page}.`)).map((s) => <Row key={s.key} s={s} hit={s.key === hit} change={change} />)}</ul>}</Load>
      {ask && (
        <Confirm title={t('settings.loosenTitle', { name: label(ask.s.key), to: show(ask.to, ask.s.unit) })} text={t('settings.loosenText', { from: show(ask.s.value, ask.s.unit) })}
          action={t('settings.loosen')} onClose={() => setAsk(null)} onYes={() => { void save(ask) }} />
      )}
    </Card>
  )
}
