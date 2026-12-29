import { useState } from 'react'
import { call, useDoing } from './api'
import { Head } from './care'
import type { Rule, View } from './types'
import { Button, IconButton, Menu, Notice, Switch, Trouble } from './ui'
import { problem, w } from './words'

const WHEN: Rule['when'][] = ['agent', 'battery', 'hot', 'disk', 'meeting']
const THEN: Rule['then'][] = ['cool', 'balanced', 'quiet', 'awake', 'hush', 'tell']
const MAX = 20

export function RulesPage({ view }: { view: View }) {
  const t = w(), s = view.settings, doing = useDoing()
  const [when, setWhen] = useState<Rule['when']>('agent')
  const [then, setThen] = useState<Rule['then']>('cool')
  const save = (rules: Rule[]) => void doing.run('save', () => call('save', { settings: { ...s, rules } }))
  if (s.off.includes('rules')) return <Notice icon="bell" title={t.rulesOff} />
  const taken = s.rules.some((r) => r.when === when && r.then === then)
  return (
    <>
      <Head title={t.rules} text={t.rulesText} />
      <div className="pad">
        {s.rules.map((r, i) => {
          const name = `${t.ruleIf[r.when]}: ${t.ruleDo[r.then]}`
          return (
            <div className="module" key={`${r.when}.${r.then}`}>
              <div className="words"><div className="t">{t.ruleIf[r.when]}</div><div className="n">{t.ruleDo[r.then]}</div></div>
              <IconButton label={`${t.remove}: ${name}`} icon="x" onClick={() => save(s.rules.filter((_, at) => at !== i))} />
              <Switch label={name} on={r.on} onChange={(on) => save(s.rules.map((x, at) => (at === i ? { ...x, on } : x)))} />
            </div>
          )
        })}
        {!s.rules.length && <p className="n">{t.rulesNone}</p>}
        <div className="module">
          <div className="words"><div className="t">{t.ruleNew}</div></div>
          <Menu label={t.ruleWhen} value={t.ruleIf[when]} items={WHEN.map((id) => ({ label: t.ruleIf[id], on: id === when, run: () => setWhen(id) }))} />
          <Menu label={t.ruleThen} value={t.ruleDo[then]} items={THEN.map((id) => ({ label: t.ruleDo[id], on: id === then, run: () => setThen(id) }))} />
          <Button tone="primary" disabled={taken || s.rules.length >= MAX} onClick={() => save([...s.rules, { when, then, on: true }])}>{t.add}</Button>
        </div>
        <Trouble text={doing.error && problem(doing.error)} />
      </div>
    </>
  )
}
