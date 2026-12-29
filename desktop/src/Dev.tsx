import { useCallback, useEffect } from 'react'
import { call, useDoing, useKept } from './api'
import type { View } from './types'
import { Head } from './care'
import { Button, Notice, Row, Section, Sure, Trouble } from './ui'
import { problem, w } from './words'

type Spent = { tokens: number; cost: number }
type Usage = { today: string; days: (Spent & { day: string })[]; tools: (Spent & { tool: string })[]; monthly: Record<string, number> }
type About = { ports: { port: number; pid: number; name: string; local: boolean }[] | null; containers: { name: string; image: string; status: string }[] | null }

const count = (v: number) => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(v)
const money = (currency: string, v: number) => new Intl.NumberFormat('en', { style: 'currency', currency, maximumFractionDigits: currency === 'IDR' || currency === 'JPY' ? 0 : 2 }).format(v)

function Spending({ usage }: { usage: Usage }) {
  const t = w()
  const sum = (from: Usage['days']) => from.reduce((a, d) => ({ tokens: a.tokens + d.tokens, cost: a.cost + d.cost }), { tokens: 0, cost: 0 })
  const today = sum(usage.days.filter((d) => d.day === usage.today)), month = sum(usage.days)
  const top = Math.max(1, ...usage.days.map((d) => d.tokens))
  const fixed = Object.entries(usage.monthly).map(([c, v]) => money(c, v)).join(' + ')
  return (
    <>
      <div className="spent">
        {([[t.devToday, today], [t.devMonth, month]] as const).map(([label, v]) => <div key={label}><div className="n">{label}</div><div className="big-num">{count(v.tokens)}</div><div className="n">{t.devCost(money('USD', v.cost))}</div></div>)}
        <div><div className="n">{t.devSubs}</div><div className="big-num">{fixed || '–'}</div><div className="n">{t.devPerMonth}</div></div>
      </div>
      {usage.days.length > 1 && <div className="daybars" role="img" aria-label={t.devDaily}>{usage.days.map((d) => <i key={d.day} style={{ height: `${Math.max(4, (d.tokens / top) * 100)}%` }} />)}</div>}
      {usage.tools.map((x) => <Row key={x.tool} title={x.tool} note={t.devTokens(count(x.tokens))}><span className="num">{money('USD', x.cost)}</span></Row>)}
      {!usage.tools.length && <p className="n">{t.devNoUsage}</p>}
    </>
  )
}

export function DevPage({ view }: { view: View }) {
  const t = w(), off = view.settings.off.includes('dev')
  const [about, setAbout] = useKept<About | null>('dev.about', null)
  const [usage, setUsage] = useKept<Usage | null>('dev.usage', null)
  const reading = useDoing('dev.read'), asking = useDoing('dev.ask'), stopping = useDoing('dev.stop')
  const read = useCallback(() => { call<About>('dev_about').then(setAbout, () => {}) }, [setAbout])
  const ask = () => void asking.run('usage', async () => setUsage(await call<Usage>('dev_usage')))
  useEffect(() => {
    if (off) return
    read()
    ask()
    const again = setInterval(read, 8000)
    return () => clearInterval(again)
  }, [off, read])
  if (off) return <Notice icon="code" title={t.devOff} />
  return (
    <>
      <Head title={t.developer} />
      <div className="pad">
      <Section title={t.devUsage} side={<Button small busy={asking.busy === 'usage'} onClick={ask}>{t.devAgain}</Button>}>
        <Trouble text={asking.error && problem(asking.error)} />
        {usage && <Spending usage={usage} />}
      </Section>
      {about?.ports && (
        <Section title={t.devPorts}>
          <Trouble text={stopping.error && problem(stopping.error)} />
          {about.ports.map((p) => (
            <Row key={`${p.pid}.${p.port}`} title={`:${p.port}  ${p.name}`} note={p.local ? t.devLocal(p.pid) : t.devOpen(p.pid)}>
              <Sure small label={t.devStop} sure={t.devSure} onYes={() => void stopping.run('stop', async () => { await call('dev_stop', { pid: p.pid }); read() })} />
            </Row>
          ))}
          {!about.ports.length && <p className="n">{t.devNoPorts}</p>}
        </Section>
      )}
      {about?.containers && (
        <Section title={t.devContainers}>
          {about.containers.map((x) => <Row key={x.name} title={x.name} note={`${x.image} · ${x.status}`} />)}
          {!about.containers.length && <p className="n">{t.devNoContainers}</p>}
        </Section>
      )}
      </div>
    </>
  )
}
