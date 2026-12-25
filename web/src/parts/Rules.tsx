import { useState, type FormEvent } from 'react'
import { send } from '../actions'
import { t } from '../i18n'
import { matches } from '../pattern'
import type { Tool, Tools } from '../types'
import { Button } from '../ui/button'
import { TextField } from '../ui/form'
import { Card, Empty } from '../ui/kit'
import { Picker } from '../ui/picker'

const POLICIES = ['block', 'ask', 'allow'] as const

/** Rules that name many tools with a pattern, also ones that do not exist yet. */
export default function Rules({ data }: { data: Tools }) {
  const [pattern, setPattern] = useState('')
  const [policy, setPolicy] = useState<Tool['policy']>('block')
  const count = (p: string) => data.tools.filter((x) => x.state !== 'gone' && matches(p.includes('/') ? p : `*/${p}`, `${x.connection}/${x.name}`)).length
  const add = async (e: FormEvent) => {
    e.preventDefault()
    if (await send('/api/m/tools/rules', 'POST', { pattern, policy })) setPattern('')
  }
  return (
    <Card title={t('tools.rules')} note={t('tools.rulesNote')}>
      <form className="toolbar ruleform" onSubmit={add}>
        <TextField label={t('tools.pattern')} placeholder={t('tools.patternExample')} value={pattern} onChange={setPattern} maxLength={170} required autoComplete="off" />
        <Picker label={t('tools.rule')} value={policy} onChange={setPolicy} options={POLICIES.map((p) => [p, t(`tools.policy.${p}`)] as const)} />
        <Button type="submit" className="btn">{t('tools.addRule')}</Button>
        <span className="m" role="status">{pattern.trim() && t('tools.matches', { count: count(pattern.trim()) })}</span>
      </form>
      {!data.rules.length ? <Empty>{t('tools.noRules')}</Empty> : (
        <ul className="list">
          {data.rules.map((r) => (
            <li key={r.pattern}>
              <div><strong><code>{r.pattern}</code></strong><p className="m">{t(`tools.policy.${r.policy}`)} · {t('tools.matches', { count: count(r.pattern) })}</p></div>
              <Button type="button" className="btn small danger" aria-label={t('tools.removeRule', { pattern: r.pattern })} onClick={() => send('/api/m/tools/rules/remove', 'POST', { pattern: r.pattern }, t('tools.ruleRemoved'))}>{t('common.delete')}</Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
