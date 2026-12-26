import { useState, type FormEvent } from 'react'
import { toast } from '../actions'
import { api } from '../api'
import type { PageProps } from '../App'
import { dateTime, number } from '../format'
import { locale, t, tx } from '../i18n'
import { reload, useLive } from '../live'
import type { JevAnswer, JevCall, JevView } from '../types'
import { Button } from '../ui/button'
import { Option } from '../ui/checkbox'
import { TextArea, TextField } from '../ui/form'
import { Card, Empty, Load, PageHeader, Segmented, Sources, Status } from '../ui/kit'
import { ExtLink, NavLink } from '../ui/link'
import { Picker } from '../ui/picker'
import * as Table from '../ui/table'
import { Legend, Rows, Segments, shade } from '../ui/plot'
import { MultiSeriesChart } from '../ui/viz'

const money = (usd: number) => new Intl.NumberFormat(locale(), { style: 'currency', currency: 'USD', maximumFractionDigits: usd < 1 ? 4 : 2 }).format(usd)
const pct = (v: number) => Math.round(v * 100)
const featureName = (f: string) => tx(`jev.feature.${f}`, f)

/** Every option or level with its probability, the winner first in the eye. */
function Bars({ name, rows, sure }: { name: string; rows: [string, number][]; sure: number }) {
  if (!rows.length) return null
  return (
    <div className="pageviz">
      <Rows
        rows={rows.map(([opt, p]) => ({ id: opt, name: opt, value: pct(p), text: `${pct(p)}%`, color: pct(p) >= sure ? 'var(--g1)' : 'var(--g3)' }))}
        max={100} label={t('jev.viz.probAria', { name })} mode="flow"
      />
    </div>
  )
}

export function Answer({ name, answer, sure }: { name: string; answer: JevAnswer; sure: number }) {
  const confidence = answer.type === 'noul' ? Math.max(answer.noul, 1 - answer.noul) : answer.confidence
  const rows: [string, number][] = answer.type === 'noul' ? [[t('jev.play.probability'), answer.noul]] : Object.entries(answer.probabilities ?? {}).sort((a, b) => b[1] - a[1])
  return (
    <div className="pad">
      <p>
        <strong>{name}: {answer.type === 'choice' ? answer.choice : answer.type === 'score' ? t('jev.play.score', { score: answer.score.toFixed(2), max: rows.length - 1 }) : `${pct(answer.noul)}%`}</strong>
        {' · '}<span className="m">{t('jev.play.confidence', { pct: pct(confidence) })}</span>
      </p>
      {pct(confidence) < sure && <p className="warnink">{t('jev.play.unsure', { pct: sure })}</p>}
      <Bars name={name} rows={rows} sure={sure} />
    </div>
  )
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return <li><span className="m">{label}</span><strong>{value}</strong>{note && <span className="m">{note}</span>}</li>
}

function Overview({ d, go }: { d: JevView; go: (to: string) => void }) {
  const sum = (k: 'calls' | 'errors' | 'tokens_in' | 'low') => d.days.reduce((n, r) => n + r[k], 0)
  const calls = sum('calls')
  const share = (n: number) => (calls ? `${Math.round((n / calls) * 100)}%` : '—')
  const byDay = new Map<string, { calls: number; low: number; errors: number }>()
  for (const r of d.days) {
    const cur = byDay.get(r.day) ?? { calls: 0, low: 0, errors: 0 }
    cur.calls += r.calls
    cur.low += r.low
    cur.errors += r.errors
    byDay.set(r.day, cur)
  }
  const [now] = useState(Date.now)
  const seriesData = Array.from({ length: 30 }, (_, i) => new Date(now + 7 * 3600_000 - (29 - i) * 86400_000).toISOString().slice(0, 10))
    .map((day) => {
      const row = byDay.get(day)
      return { date: new Date(`${day}T00:00:00Z`), calls: row?.calls ?? 0, low: row?.low ?? 0, errors: row?.errors ?? 0 }
    })
  const formatDay = (row: Record<string, unknown>) => {
    const dt = row.date instanceof Date ? row.date : new Date()
    return dt.toLocaleDateString(locale(), { day: 'numeric', month: 'short', timeZone: 'UTC' })
  }
  const features = [...new Set(d.days.map((r) => r.feature))]
  const totalTokens = sum('tokens_in')
  // The legend has room for four features; a fifth and later are counted together.
  const byTokens = features
    .map((f) => ({ id: f, name: featureName(f), value: d.days.filter((r) => r.feature === f).reduce((n, r) => n + r.tokens_in, 0) }))
    .filter((x) => x.value > 0)
    .sort((a, b) => b.value - a.value)
  const rest = byTokens.slice(4).reduce((n, x) => n + x.value, 0)
  const tokenParts = [...byTokens.slice(0, 4).map((x, i) => ({ ...x, color: shade(i) })), { id: ' other', name: t('widget.other'), value: rest, color: 'var(--ch-muted)' }]
  const series = [
    { key: 'calls', name: t('jev.calls'), kind: 'area' as const, color: 'var(--g1)' },
    { key: 'low', name: t('jev.low'), kind: 'line' as const, color: 'var(--wrn)' },
    { key: 'errors', name: t('jev.errors'), kind: 'bar' as const, color: 'var(--dng)' },
  ]
  return (
    <>
      <Card title={t('jev.today')}>
        <ul className="stats">
          <Stat label={t('jev.calls')} value={number(d.today.calls)} note={t('jev.ofCap', { cap: number(d.caps.calls) })} />
          <Stat label={t('jev.tokens')} value={number(d.today.tokens)} note={t('jev.ofCap', { cap: number(d.caps.tokens) })} />
          <Stat label={t('jev.p95')} value={d.p95 === null ? '—' : t('jev.ms', { n: number(d.p95) })} />
        </ul>
      </Card>
      <Card title={t('jev.month')}>
        <ul className="stats">
          <Stat label={t('jev.cost')} value={money((totalTokens * d.price) / 1e6)} note={t('jev.estimate')} />
          <Stat label={t('jev.low')} value={share(sum('low'))} note={t('jev.share', { count: sum('low') })} />
          <Stat label={t('jev.errors')} value={share(sum('errors'))} note={t('jev.share', { count: sum('errors') })} />
        </ul>
      </Card>
      {calls ? (
        <>
          <Card title={t('jev.history')}>
            <div className="pageviz">
              <MultiSeriesChart
                data={seriesData}
                xKey="date"
                height={260}
                formatValue={number}
                formatX={formatDay}
                series={series}
                label={t('jev.viz.historyAria')}
              />
              <Legend parts={series.map((s) => ({ id: s.key, name: s.name, value: sum(s.key as 'calls' | 'low' | 'errors'), color: s.color, mark: s.key === 'errors' ? 'danger' : s.key === 'low' ? 'warn' : undefined }))} />
            </div>
          </Card>
          <Card title={t('jev.byFeature')}>
            {byTokens.length > 0 && (
              <div className="pageviz">
                <p className="m">{t('jev.tokens')}: {number(totalTokens)}</p>
                <Segments parts={tokenParts} label={t('jev.viz.tokensAria')} />
              </div>
            )}
            <Table.Table label={t('jev.byFeature')}>
              <Table.Head columns={[t('jev.log.feature'), { text: t('jev.calls'), num: true }, { text: t('jev.tokens'), num: true }]} />
              <Table.Body>
                {features.map((f) => {
                  const rows = d.days.filter((r) => r.feature === f)
                  return <Table.Row key={f}><Table.RowHead>{featureName(f)}</Table.RowHead><Table.Cell className="num">{number(rows.reduce((n, r) => n + r.calls, 0))}</Table.Cell><Table.Cell className="num">{number(rows.reduce((n, r) => n + r.tokens_in, 0))}</Table.Cell></Table.Row>
                })}
              </Table.Body>
            </Table.Table>
          </Card>
        </>
      ) : <Card><Empty>{t('jev.log.never')} <NavLink className="btn small" to="/jev/playground" go={go}>{t('jev.log.try')}</NavLink></Empty></Card>}
      <p className="m">{t('jev.model', { model: d.model })}. {t('jev.modelNote')}</p>
    </>
  )
}

function Calls({ sure, go }: { sure: number; go: (to: string) => void }) {
  const [feature, setFeature] = useState('')
  const [outcome, setOutcome] = useState<'' | 'ok' | 'failed'>('')
  const [low, setLow] = useState(false)
  const [before, setBefore] = useState<number[]>([])
  const [open, setOpen] = useState(0)
  const query = new URLSearchParams({ ...(feature && { feature }), ...(outcome && { outcome }), ...(low && { low: '1' }), ...(before.length && { before: String(before.at(-1)) }) })
  const q = useLive<{ calls: JevCall[]; more: boolean }>(`/api/m/jev/calls?${query}`)
  const filter = (set: () => void) => { set(); setBefore([]) }
  // "Nothing was ever called" and "nothing matches" are different states; only the second needs filters.
  const filtered = !!(feature || outcome || low)
  const none = !filtered && !before.length && q.data?.calls.length === 0
  const clear = () => filter(() => { setFeature(''); setOutcome(''); setLow(false) })
  return (
    <Card title={t('jev.log.title')} quiet>
      {!none && <div className="filters">
        <Picker label={t('jev.log.feature')} value={feature} onChange={(v) => filter(() => setFeature(v))} options={[['', t('jev.log.all')], ['playground', featureName('playground')], ['mcp', featureName('mcp')], ['mail', featureName('mail')], ['today', featureName('today')], ['security', featureName('security')]]} />
        <Segmented label={t('jev.log.outcome')} value={outcome} onChange={(v) => filter(() => setOutcome(v))} options={[['', t('jev.log.all')], ['ok', t('jev.log.ok')], ['failed', t('jev.log.failed')]] as const} />
        <Option label={t('jev.log.unsure')} checked={low} onChange={(v) => filter(() => setLow(v))} />
      </div>}
      <Load q={q}>
        {({ calls, more }) => (
          <>
            {none && <Empty>{t('jev.log.never')} <NavLink className="btn small" to="/jev/playground" go={go}>{t('jev.log.try')}</NavLink></Empty>}
            {!none && !calls.length && <Empty>{t('jev.log.empty')} {filtered && <Button type="button" className="btn small" onClick={clear}>{t('jev.log.clear')}</Button>}</Empty>}
            <ul className="list">
              {calls.map((c) => (
                <li key={c.id}>
                  <div>
                    <Status s={c.outcome !== 'ok' ? 'danger' : (c.confidence_min ?? 1) * 100 < sure ? 'warn' : 'ok'} label={`${featureName(c.feature)} · ${c.caller}`} />
                    <p className="m">{dateTime(c.at)} · {t('jev.ms', { n: number(c.ms) })} · {number(c.tokens_in)} {t('jev.log.tokens')}{c.confidence_min !== null && ` · ${t('jev.play.confidence', { pct: pct(c.confidence_min) })}`}{c.outcome !== 'ok' && ` · ${tx(`errors.${c.outcome}`, c.outcome)}`}</p>
                  </div>
                  <Button type="button" className="btn small" aria-expanded={open === c.id} onClick={() => setOpen(open === c.id ? 0 : c.id)}>{t('jev.log.details')}</Button>
                  {open === c.id && (
                    <div className="fill">
                      {Object.entries(c.answers).map(([name, a]) => <Answer key={name} name={name} answer={a} sure={sure} />)}
                      {!Object.keys(c.answers).length && <p className="m">{t('jev.log.noAnswers')}</p>}
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {(more || !!before.length) && (
              <div className="row end pad">
                {!!before.length && <Button type="button" className="btn small" onClick={() => setBefore((b) => b.slice(0, -1))}>{t('logs.previous')}</Button>}
                {more && <Button type="button" className="btn small" onClick={() => setBefore((b) => [...b, calls.at(-1)!.id])}>{t('jev.log.more')}</Button>}
              </div>
            )}
          </>
        )}
      </Load>
    </Card>
  )
}

/** `name: when it applies`, one per line. */
export const options = (text: string) => Object.fromEntries(text.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
  const [name, ...rest] = l.split(':')
  return [name.trim().replace(/\s+/g, '_'), rest.join(':').trim()]
}))

function Playground({ sure }: { sure: number }) {
  const [state, setState] = useState('')
  const [type, setType] = useState<'choice' | 'score' | 'noul'>('choice')
  const [instructions, setInstructions] = useState('')
  const [lines, setLines] = useState('')
  const [busy, setBusy] = useState(false)
  const [out, setOut] = useState<{ answers: Record<string, JevAnswer>; tokens: number } | null>(null)
  const list = lines.split('\n').map((l) => l.trim()).filter(Boolean)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (type !== 'noul' && list.length < 2) { toast.warning(t('jev.play.badOptions')); return }
    setBusy(true)
    try {
      const question = { type, instructions, ...(type === 'choice' ? { criteria: options(lines) } : type === 'score' ? { criteria: list } : {}) }
      setOut(await api('/api/m/jev/decide', 'POST', { state, questions: { answer: question } }))
    } catch (err) {
      setOut(null)
      toast.error((err as Error).message)
    }
    setBusy(false)
    reload()
  }
  return (
    <div className="cols">
      <Card title={t('jev.play.title')} note={t('jev.play.lead')}>
        <form className="pad" onSubmit={submit}>
          <TextArea label={t('jev.play.state')} placeholder={t('jev.play.statePlaceholder')} value={state} onChange={setState} rows={6} />
          <Segmented label={t('jev.play.type')} value={type} onChange={(v) => { setType(v); setOut(null) }} options={[['choice', t('jev.play.choice')], ['score', t('jev.play.rate')], ['noul', t('jev.play.noul')]] as const} />
          <TextField label={t('jev.play.instructions')} placeholder={t('jev.play.instructionsPlaceholder')} value={instructions} onChange={setInstructions} maxLength={500} />
          {type !== 'noul' && <TextArea label={t(type === 'choice' ? 'jev.play.options' : 'jev.play.levels')} placeholder="" value={lines} onChange={setLines} rows={4} />}
          <div className="row end"><Button type="submit" className="primary" disabled={busy || !state.trim()}>{t(busy ? 'jev.play.asking' : 'jev.play.ask')}</Button></div>
        </form>
      </Card>
      {out && (
        <Card title={t('jev.play.answer')} note={t('jev.play.used', { tokens: number(out.tokens) })}>
          {Object.entries(out.answers).map(([name, a]) => <Answer key={name} name={name} answer={a} sure={sure} />)}
        </Card>
      )}
    </div>
  )
}

export default function Jev({ url, go }: PageProps) {
  const q = useLive<JevView>('/api/m/jev/list')
  const [now] = useState(Date.now)
  const tab = url.split('?')[0].split('/')[2]
  return (
    <>
      <PageHeader title={t(tab === 'log' ? 'nav.callLog' : tab === 'playground' ? 'nav.playground' : 'nav.jev')} lead={t('jev.lead')}>
        <ExtLink className="btn" href="https://console.typesafe.ai">{t('jev.console')}</ExtLink>
      </PageHeader>
      <Load q={q} rows={6}>
        {(d) => {
          if (!d.configured) return <Card><Empty>{t('jev.setup')}</Empty></Card>
          if (tab === 'log') return <Calls sure={d.sure} go={go} />
          if (tab === 'playground') return <Playground sure={d.sure} />
          return <><Sources sources={d.sources} now={now} /><Overview d={d} go={go} /></>
        }}
      </Load>
    </>
  )
}
