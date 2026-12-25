import { useCallback, useState } from 'react'
import { share, sourceError } from '../format'
import { locale, t, tx } from '../i18n'
import { useLive } from '../live'
import type { Usage as Data, UsageQuery } from '../types'
import { Brand } from '../ui/brand'
import { Card, Empty, Load, PageHeader, Segmented, Sources } from '../ui/kit'
import { Picker } from '../ui/picker'
import * as Table from '../ui/table'
import { ThresholdAreaChart } from '../ui/viz'

const count = (v: number) => new Intl.NumberFormat(locale(), { notation: v >= 10_000 ? 'compact' : 'standard', maximumFractionDigits: v >= 10_000 ? 1 : 0 }).format(v)
const bytes = (v: number) => {
  const [unit, size] = v >= 1e9 ? ['GB', 1e9] : v >= 1e6 ? ['MB', 1e6] : ['KB', 1e3]
  return `${new Intl.NumberFormat(locale(), { maximumFractionDigits: 1 }).format(v / size)} ${unit}`
}
const show = (metric: string, v: number) => (metric.endsWith('.bytes') ? bytes(v) : count(v))
const name = (metric: string) => tx(`usage.metric.${metric}`, metric)

/** Where today lands at midnight UTC if the pace holds. Too early in the day it says nothing. */
function forecast(used: number, now: number) {
  const passed = (now / 1000) % 86_400
  return passed < 3600 ? null : (used / passed) * 86_400
}

function Limits({ limits, now }: { limits: Data['limits']; now: number }) {
  // The one closest to its limit first; one that is not known goes last.
  const sorted = [...limits].sort((a, b) => (b.used ?? -1) / b.limit - (a.used ?? -1) / a.limit)
  return (
    <Card title={t('usage.now')}>
      <ul className="budgets">
        {sorted.map((l) => {
          const pct = l.used === null ? 0 : (l.used / l.limit) * 100
          const ahead = l.used !== null && l.per === 'day' ? forecast(l.used, now) : null
          const mark = pct >= 90 ? 'danger' : pct >= 70 ? 'warn' : 'ok'
          return (
            <li key={l.metric}>
              <p><span>{name(l.metric)}</span><strong>{l.used === null ? '—' : pct >= 1 && pct < 10 ? `${pct.toFixed(1)}%` : share(pct)}</strong></p>
              <div className={`budget ${mark}`} role="meter" aria-label={name(l.metric)} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round(pct))}>{pct > 0 && <i style={{ width: `${Math.min(100, pct)}%` }} />}</div>
              <p className="m">{l.used === null ? t('usage.unknown') : `${t('usage.of', { used: show(l.metric, l.used), limit: show(l.metric, l.limit) })} · ${t(`usage.per.${l.per}`)}`}</p>
              {ahead !== null && ahead > 0 && <p className="m">{t('usage.forecast', { value: show(l.metric, ahead) })}</p>}
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

function projectSeries(rows: { date: Date; value: number | null }[], horizonDays: number): { date: Date; value: number }[] {
  const valid = rows.filter((r): r is { date: Date; value: number } => typeof r.value === 'number')
  if (valid.length < 4) return []
  const recent = valid.slice(-14)
  const n = recent.length
  const xs = recent.map((r) => r.date.getTime() / 86_400_000)
  const xMean = xs.reduce((a, b) => a + b, 0) / n
  const yMean = recent.reduce((a, r) => a + r.value, 0) / n
  const denom = xs.reduce((a, x) => a + (x - xMean) ** 2, 0)
  if (!denom) return []
  const slope = recent.reduce((a, r, i) => a + (xs[i] - xMean) * (r.value - yMean), 0) / denom
  if (!(slope > 0)) return []
  const last = recent[n - 1]
  return [
    { date: last.date, value: last.value },
    ...Array.from({ length: horizonDays }, (_, i) => ({
      date: new Date(last.date.getTime() + (i + 1) * 86_400_000),
      value: Math.max(0, last.value + slope * (i + 1)),
    })),
  ]
}

function History({ days, limits }: { days: Data['days']; limits: Data['limits'] }) {
  // Cloudflare counts D1 by database id; the Databases page knows the names.
  const known = useLive<{ databases: { id: string; name: string }[] }>('/api/m/databases/list').data?.databases ?? []
  const called = (key: string) => known.find((d) => d.id === key || d.id.endsWith(`:${key}`))?.name ?? (/^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(key) ? `${t('usage.database')} ${key.slice(0, 8)}` : key)
  const metrics = [...new Set(days.flatMap((d) => Object.keys(d.data)))].filter((k) => !k.startsWith('by:') && !k.startsWith('github.') && !['d1.readQueries', 'd1.writeQueries', 'r2.objects'].includes(k))
  const [chosen, setChosen] = useState('d1.rowsWritten')
  const [span, setSpan] = useState<'31' | '365'>('31')
  const metric = metrics.includes(chosen) ? chosen : metrics[0]
  const formatX = useCallback((d: Record<string, unknown>) => (d.date instanceof Date ? d.date.toLocaleDateString(locale(), { day: 'numeric', month: 'short', timeZone: 'UTC' }) : ''), [])
  const format = useCallback((v: number) => show(metric ?? '', v), [metric])
  if (!metric) return null
  const shown = days.slice(-Number(span))
  const chartData = shown.map((d) => ({ date: new Date(`${d.day}T00:00:00Z`), value: typeof d.data[metric] === 'number' ? (d.data[metric] as number) : null }))
  const projData = projectSeries(chartData, 7)
  const matchingLimit = limits.find((l) => l.metric === metric)?.limit
  const maxVal = chartData.reduce((m, r) => (typeof r.value === 'number' ? Math.max(m, r.value) : m), 0)
  const threshold = matchingLimit && maxVal >= matchingLimit * 0.5 ? { y1: matchingLimit * 0.85, y2: matchingLimit } : undefined
  const last = [...days].reverse().find((d) => d.data[`by:${metric}`])
  const split = Object.entries((last?.data[`by:${metric}`] ?? {}) as Record<string, number>).sort((a, b) => b[1] - a[1]).slice(0, 10)
  return (
    <Card title={t('usage.history')} note={projData.length >= 2 ? t('usage.vizProjection') : undefined} actions={<Segmented label={t('usage.span')} value={span} options={[['31', t('usage.d31')], ['365', t('usage.d365')]] as const} onChange={setSpan} />}>
      <div className="pad"><Picker label={t('usage.what')} value={metric} options={metrics.map((m) => [m, name(m)] as const)} onChange={setChosen} /></div>
      <div className="pageviz">
        <ThresholdAreaChart
          key={`${metric}${span}`}
          data={chartData}
          series={[{ key: 'value', name: name(metric), color: 'var(--g1)' }]}
          threshold={threshold}
          projection={projData.length >= 2 ? { data: projData, stroke: 'var(--g2)', showEndLabel: !threshold, formatEndLabel: format } : undefined}
          formatValue={format}
          formatX={formatX}
          height={260}
          label={t('usage.chart', { name: name(metric) })}
        />
      </div>
      {!!split.length && (
        <Table.Table label={t('usage.split')}>
          <Table.Head columns={[t('usage.name'), { text: t('usage.value'), num: true }]} />
          <Table.Body>{split.map(([key, v]) => <Table.Row key={key}><Table.RowHead>{called(key)}</Table.RowHead><Table.Cell className="num">{format(v)}</Table.Cell></Table.Row>)}</Table.Body>
        </Table.Table>
      )}
    </Card>
  )
}

function Queries({ title, list }: { title: string; list: UsageQuery[] }) {
  if (!list.length) return null
  return (
    <Card title={title}>
      <Table.Table label={title}>
        <Table.Head columns={[t('usage.statement'), { text: t('usage.runs'), num: true }, { text: t('usage.rowsRead'), num: true }, { text: t('usage.rowsWritten'), num: true }, { text: t('usage.efficiency'), num: true }]} />
        <Table.Body>
          {list.map((q, i) => (
            <Table.Row key={i}>
              <Table.RowHead><code className="sql">{q.query}</code></Table.RowHead>
              <Table.Cell className="num">{count(q.runs)}</Table.Cell>
              <Table.Cell className="num">{count(q.rowsRead)}</Table.Cell>
              <Table.Cell className="num">{count(q.rowsWritten)}</Table.Cell>
              <Table.Cell className="num">{q.rowsRead ? (q.rowsReturned / q.rowsRead).toFixed(2) : '—'}</Table.Cell>
            </Table.Row>
          ))}
        </Table.Body>
      </Table.Table>
    </Card>
  )
}

export default function Usage() {
  const q = useLive<Data>('/api/m/usage/list')
  const [now] = useState(Date.now)
  return (
    <>
      <PageHeader title={<><Brand app="cloudflare" />{t('nav.usage')}</>} lead={t('usage.lead')} />
      <Load q={q} rows={6}>
        {(d) => {
          if (!d.configured) return <Card><Empty>{t('usage.setup')}</Empty></Card>
          // GitHub's own numbers, and why they are missing, are on the GitHub page.
          const errors = Object.entries(d.errors).filter(([part]) => part !== 'github')
          return (
            <>
              <Sources sources={d.sources} now={now} />
              {!!errors.length && <div className="banner" role="status"><strong>{t('usage.partial')}</strong>{errors.map(([part, error]) => <p key={part}>{t('usage.error', { part: tx(`usage.part.${part.replace('.', '_')}`, part), error: sourceError(error) })}</p>)}</div>}
              {d.days.length ? <><Limits limits={d.limits} now={now} /><History days={d.days} limits={d.limits} /></> : <Card><Empty>{t('usage.none')}</Empty></Card>}
              <Queries title={t('usage.writes')} list={d.writes} />
              <Queries title={t('usage.reads')} list={d.reads} />
            </>
          )
        }}
      </Load>
    </>
  )
}
