import { useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { actionName, age, appMark, attentionTitle, bytes, certDays, ms, number, pct, percent, share, visible, type Node, type SourceState } from '../format'
import { kanbanWords, locale, mailWords, t, tx, usageWords } from '../i18n'
import { useLive } from '../live'
import { buckets, shorten } from '../plot'
import type { AppMonitor, DbView, Event, Host, JevView, KanbanBoards, KanbanComputers, KanbanOverview, KanbanView, LogPage, MailView, Renewal, Repo, T3, Tools, Usage, Vault } from '../types'
import { endStep, flow, machineStats, runName, runParts, type RunState, runState, stageParts, threadParts, toolRows, vaultTotals, verdictParts } from './summaries'
import { Button } from '../ui/button'
import { Empty, Skeleton, Status } from '../ui/kit'
import { ExtLink } from '../ui/link'
import { Columns, Dial, Flow, Frame, Heat, Legend, markColor, Name, Rows, Segments, shade, Treemap, type Row, type RowPart, type Shape, type Size } from '../ui/plot'
import { Scroll } from '../ui/scroll'
import { ThresholdAreaChart } from '../ui/viz'

export type GoFn = (path: string) => void
type Live = { setSource?: (s: string) => void }

/** "live" data age, or the honest reason there is none. */
export function sourceFresh(sources: SourceState[] | undefined, id: string, now: number) {
  const s = sources?.find((x) => x.source === id)
  if (!s) return t('source.notSet', { source: id })
  return `${id}, ${age(s.ok_at, now)}${s.state === 'stale' ? ` (${t('source.stale')})` : ''}`
}

/** Tells the card header how old the data is, once it is known. */
function useSource(setSource: Live['setSource'], text: string) {
  useEffect(() => { if (text) setSource?.(text) }, [text, setSource])
}

/** The words of another page, for the names of its metrics or categories. */
function useWords(load: () => Promise<void>) {
  const [, ready] = useState(0)
  useEffect(() => { void load().then(() => ready((n) => n + 1)) }, [load])
}

const days = (count: number) => t('hub.days', { count })
const dueIn = (count: number) => (count < 0 ? t('hub.overdue', { count: -count }) : days(count))
const shortDate = (d: Date) => d.toLocaleDateString(locale(), { day: 'numeric', month: 'short' })
const clock = (at: number) => new Date(at * 1000).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })
const rowsMode = (shape: Shape) => (shape === 'large' ? 'scroll' as const : 'fit' as const)

type TrendRow = { date: Date; value: number }
/** One value over time. With fewer than two readings there is no line to draw, so it says so. */
function Trend({ rows, name, label, format, size, limit, bad }: { rows: TrendRow[]; name: string; label: string; format: (v: number) => string; size: Size; limit?: number; bad?: boolean }) {
  if (rows.length < 2) return <Empty>{t('widget.oneReading')}</Empty>
  const short = rows[rows.length - 1].date.getTime() - rows[0].date.getTime() < 3 * 86_400_000
  return (
    <ThresholdAreaChart
      data={rows}
      series={[{ key: 'value', name, color: bad ? 'var(--dng)' : 'var(--g1)' }]}
      threshold={limit === undefined ? undefined : { y1: limit, y2: 100 }}
      formatValue={format}
      formatX={(d) => (d.date instanceof Date ? (short ? d.date.toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : shortDate(d.date)) : '')}
      compact={size.h < 230}
      label={label}
    />
  )
}

const latest = (events: Event[], now: number) => (
  <Scroll label={t('widget.activity')}>
    <ul className="mini">
      {events.map((e) => (
        <li key={`${e.at}${e.kind}${e.code}${JSON.stringify(e.params)}`}>
          <span>{e.kind === 'audit' ? [actionName(e.code), e.params.target].filter(Boolean).join(': ') : e.kind === 'resolved' ? t('widget.resolved', { title: attentionTitle(e.code, e.params) }) : attentionTitle(e.code, e.params)}</span>
          <span className="m">{age(e.at, now)}</span>
        </li>
      ))}
    </ul>
  </Scroll>
)

export function AppsWidget({ watched, go }: { watched: AppMonitor[]; go: GoFn }) {
  if (!watched.length) return <Empty>{t('widget.noApps')}</Empty>
  const up = watched.filter((m) => m.state === 'up').length
  const times = watched.map((m) => m.ms).filter((v): v is number => v !== null)
  const rows: Row[] = watched.map((m) => ({
    id: m.id, name: m.name, mark: appMark[m.state], slots: m.days,
    text: m.state === 'up' ? ms(m.ms) : t(`apps.state.${m.state}`),
    note: `${t('apps.uptime')}: ${percent(m.uptime.pct)}`,
    open: () => go(`/apps?a=${m.id}`),
  }))
  return (
    <Frame
      value={watched.every((m) => m.state === 'unknown') ? '—' : `${number(up)}/${number(watched.length)}`} label={t('widget.appsUp')}
      note={times.length ? t('widget.avgMs', { ms: ms(times.reduce((a, b) => a + b, 0) / times.length) }) : undefined}
      tone={watched.some((m) => m.state === 'down') ? 'bad' : undefined}
      chart={(shape) => <Rows rows={rows} label={t('widget.appsLabel')} mode={rowsMode(shape)} />}
    />
  )
}

export function DiskWidget({ fullest, points, limit }: { fullest?: Node; points?: [number, number][]; limit: number }) {
  if (!fullest || fullest.disk_pct === null) return <Empty>{t('widget.noDisk')}</Empty>
  const bad = fullest.disk_pct >= limit
  return (
    <Frame
      value={pct(fullest.disk_pct)} label={t('widget.limitPct', { limit })} tone={bad ? 'bad' : fullest.disk_pct >= limit - 15 ? 'soon' : undefined}
      chart={(_, size) => <Trend rows={(points ?? []).map(([at, value]) => ({ date: new Date(at * 1000), value }))} name={fullest.name} label={t('widget.diskHistory', { name: fullest.name, limit })} format={pct} size={size} limit={limit} bad={bad} />}
    />
  )
}

/** Disk or memory of every device, the fullest first. */
export function DeviceBarsWidget({ nodes, metric, limit, go }: { nodes: Node[]; metric: 'disk_pct' | 'mem_pct'; limit: number; go: GoFn }) {
  const rows = nodes.filter((n) => n[metric] !== null).sort((a, b) => b[metric]! - a[metric]!).map((n): Row => ({
    id: n.name, name: n.name, value: n[metric]!, text: pct(n[metric]),
    mark: n[metric]! >= limit ? 'danger' : n[metric]! >= limit - 15 ? 'warn' : undefined,
    open: () => go(`/devices?n=${encodeURIComponent(n.name)}`),
  }))
  if (!rows.length) return <Empty>{t('widget.noFresh')}</Empty>
  return (
    <Frame
      value={rows[0].text} label={rows[0].name} note={t('widget.devicesCount', { count: rows.length })} tone={rows[0].mark === 'danger' ? 'bad' : rows[0].mark === 'warn' ? 'soon' : undefined}
      chart={(shape) => <Rows rows={rows} max={100} label={t(metric === 'disk_pct' ? 'widget.barsLabel' : 'widget.memoryLabel')} mode={rowsMode(shape)} />}
    />
  )
}

export function TlsWidget({ certs, notice, now }: { certs: Host[]; notice: number; now: number }) {
  if (!certs.length) return <Empty>{t('widget.noCheck')}</Empty>
  const rows = certs.map((c): Row => {
    const left = certDays(c.cert_expires, now) ?? 0
    return { id: c.name, name: c.name, value: left, text: dueIn(left), mark: left < 3 ? 'danger' : left < notice ? 'warn' : undefined }
  })
  const left = rows[0].value!
  // Certificates last 90 days at most here, so that is a full dial.
  const at = (d: number) => Math.min(100, Math.round((d / 90) * 100))
  return (
    <Frame
      value={dueIn(left)} label={certs[0].name} note={t('widget.certsCount', { count: certs.length })} tone={rows[0].mark === 'danger' ? 'bad' : rows[0].mark === 'warn' ? 'soon' : undefined}
      dial={(text) => <Dial text={text} bad={rows[0].mark === 'danger'} value={at(left)} marks={[at(3), at(notice)]} color={rows[0].mark && markColor[rows[0].mark]} label={t('widget.tlsLabel', { name: certs[0].name, days: left })} />}
      chart={(shape) => <Rows rows={rows} max={Math.max(90, ...rows.map((r) => r.value!))} label={t('widget.certsLabel')} mode={rowsMode(shape)} />}
    />
  )
}

export function NextWidget({ dues }: { dues: Renewal[] }) {
  if (!dues.length) return <Empty>{t('widget.noDate')}</Empty>
  const sorted = [...dues].sort((a, b) => a.days - b.days)
  const rows = sorted.map((d): Row => ({ id: `${d.id}`, name: d.name, value: Math.max(0, d.days), text: dueIn(d.days), mark: d.days <= 0 ? 'danger' : d.days <= 7 ? 'warn' : undefined, note: d.amount }))
  return (
    <Frame
      value={rows[0].text} label={rows[0].name} note={t('widget.duesCount', { count: dues.length })} tone={sorted[0].days <= 0 ? 'bad' : sorted[0].days <= 7 ? 'soon' : undefined}
      chart={(shape) => <Rows rows={rows} label={t('widget.nextLabel')} mode={rowsMode(shape)} />}
    />
  )
}

export function GitHubWidget({ repos, prs }: { repos: Repo[]; prs: { repo: string; title: string; url: string }[] }) {
  if (!repos.length && !prs.length) return <Empty>{t('widget.noGithub')}</Empty>
  const failed = repos.filter((r) => r.ci === 'failure')
  const alerts = repos.filter((r) => r.ci !== 'failure' && (r.alerts ?? 0) > 0)
  const passed = repos.filter((r) => r.ci === 'success' && !r.alerts)
  const other = repos.filter((r) => !failed.includes(r) && !alerts.includes(r) && !passed.includes(r))
  const parts: RowPart[] = [
    { id: 'failed', name: t('widget.ciFailed'), value: failed.length, color: 'var(--dng)', mark: 'danger' },
    { id: 'alerts', name: t('widget.ciAlerts'), value: alerts.length, color: 'var(--wrn)', mark: 'warn' },
    { id: 'passed', name: t('widget.ciPassed'), value: passed.length, color: 'var(--g1)' },
    { id: 'other', name: t('widget.ciOther'), value: other.length, color: 'var(--ch-muted)' },
  ]
  return (
    <Frame
      value={number(prs.length)} label={t('widget.openPrs')} note={t('widget.reposCount', { count: repos.length })}
      chart={() => (repos.length ? <Segments parts={parts} label={t('widget.githubLabel', { prs: prs.length })} /> : <Empty>{t('widget.noRepo')}</Empty>)}
      list={(
        <Scroll label={t('nav.github')}>
          <ul className="mini">
            {[...failed, ...alerts, ...other, ...passed].map((r) => (
              <li key={r.name}>
                <ExtLink href={r.url}><Name text={r.name} /></ExtLink>
                <Status s={r.ci === 'failure' ? 'danger' : r.alerts ? 'warn' : r.ci === 'success' ? 'ok' : 'unknown'} label={r.ci === 'failure' ? t('hub.ciFailed') : r.alerts ? t('hub.findings', { count: r.alerts }) : r.ci === 'success' ? t('hub.ciPassed') : '—'} />
              </li>
            ))}
          </ul>
        </Scroll>
      )}
    />
  )
}

/** The server gives only the latest events, so the days before the oldest one are not known. */
const LATEST = 40
function heat(events: Event[], count: number, now: number) {
  const full = events.length >= LATEST
  const oldest = Math.min(...events.map((e) => e.at * 1000))
  const tally = new Map<string, number>()
  for (const e of events) {
    const d = new Date(e.at * 1000), key = `${d.toDateString()}/${Math.floor(d.getHours() / 6)}`
    tally.set(key, (tally.get(key) ?? 0) + 1)
  }
  return [0, 1, 2, 3].map((part) => {
    const hours = `${String(part * 6).padStart(2, '0')}–${String(part * 6 + 6).padStart(2, '0')}`
    return {
      id: hours, name: hours,
      cells: Array.from({ length: count }, (_, i) => {
        const d = new Date(now)
        d.setHours(0, 0, 0, 0)
        d.setDate(d.getDate() - (count - 1 - i))
        const end = new Date(d).setHours(part * 6 + 6), start = new Date(d).setHours(part * 6)
        return { id: `${d.getTime()}`, title: `${shortDate(d)}, ${hours}`, value: start > now || (full && end <= oldest) ? null : tally.get(`${d.toDateString()}/${part}`) ?? 0 }
      }),
    }
  })
}

export function ActivityWidget({ events, now }: { events: Event[]; now: number }) {
  if (!events.length) return <Empty>{t('widget.noActivity')}</Empty>
  const recent = events.filter((e) => now / 1000 - e.at < 86_400).length
  return (
    <Frame
      value={`${number(recent)}${recent >= LATEST ? '+' : ''}`} label={t('widget.last24')} note={t('widget.latestAge', { age: age(events[0].at, now) })}
      chart={(shape, { w }) => {
        const room = shape === 'wide' ? w * 0.7 : w
        const n = Math.max(5, Math.min(28, Math.floor((room - 50) / 26)))
        return <Heat rows={heat(events, n, now)} label={t('widget.activityLabel')} format={(v) => t('widget.eventsCount', { count: v })} ends={[shortDate(new Date(now - (n - 1) * 86_400_000)), t('widget.today')]} />
      }}
      list={latest(events, now)}
    />
  )
}

export function DeploysWidget({ workers, now }: { workers: { name: string; deployed_at?: string }[]; now: number }) {
  if (!workers.length) return <Empty>{t('widget.noWorkers')}</Empty>
  const at = (d?: string) => Date.parse(d ?? '') || 0
  const sorted = [...workers].sort((a, b) => at(b.deployed_at) - at(a.deployed_at))
  const rows = sorted.map((k): Row => {
    const when = at(k.deployed_at)
    return { id: k.name, name: k.name, value: when ? Math.max(0, (now - when) / 86_400_000) : 0, text: when ? age(when / 1000, now) : '—' }
  })
  return (
    <Frame
      value={number(workers.length)} label={t('widget.workersWord', { count: workers.length })} note={t('widget.latestAge', { age: rows[0].text })}
      chart={(shape) => <Rows rows={rows} label={t('widget.deploysLabel')} mode={rowsMode(shape)} />}
    />
  )
}

export function DatabasesWidget({ go, setSource }: { go: GoFn } & Live) {
  const q = useLive<DbView>('/api/m/databases/list')
  useSource(setSource, q.data ? sourceFresh(q.data.sources, 'usage', Date.now()) : '')
  if (!q.data) return q.error ? <Empty>{q.error}</Empty> : <Skeleton rows={3} />
  const all = q.data.databases.filter((d) => !d.hidden)
  if (!all.length) return <Empty>{t('widget.noDb')}</Empty>

  const bad = (d: (typeof all)[number]) => d.problems.some((p) => p.severity !== 'info')
  const healthy = all.filter((d) => !bad(d)).length
  // The numbers of a database that Orbit measures itself are bytes, not requests: they do not add up with the others.
  const counted = all.filter((d) => d.provider !== 'custom' && d.spark.length)
  const len = Math.max(0, ...counted.map((d) => d.spark.length))
  const spark = Array.from({ length: len }, (_, i): TrendRow => ({
    date: new Date(Date.now() - (len - 1 - i) * 86_400_000),
    value: counted.reduce((n, d) => n + (d.spark[d.spark.length - len + i] ?? 0), 0),
  }))
  const rows = [...all].sort((a, b) => (b.bytes ?? -1) - (a.bytes ?? -1)).map((d): Row => ({ id: d.id, name: d.name, value: d.bytes ?? 0, text: bytes(d.bytes), mark: bad(d) ? 'warn' : undefined, color: 'var(--g1)', open: () => go(`/databases/${encodeURIComponent(d.id)}`) }))
  const sizes = (mode: 'fit' | 'scroll') => <Rows rows={rows} label={t('widget.dbSizes')} mode={mode} />
  return (
    <Frame
      value={`${number(healthy)}/${number(all.length)}`} label={t('widget.dbOk')} tone={healthy < all.length ? 'soon' : undefined}
      note={t('widget.dbStored', { size: bytes(all.reduce((n, d) => n + (d.bytes ?? 0), 0)) })}
      chart={(_, size) => (spark.length < 2 ? sizes('fit') : <Trend rows={spark} name={t('widget.dbRows')} label={t('widget.dbLabel')} format={number} size={size} />)}
      list={spark.length < 2 ? undefined : sizes('scroll')}
    />
  )
}

export function MailWidget({ go, setSource }: { go: GoFn } & Live) {
  const q = useLive<MailView>('/api/m/mail/list')
  useWords(mailWords)
  useSource(setSource, q.data?.accounts.length ? t('widget.mailSynced', { age: age(Math.min(...q.data.accounts.map((a) => a.synced_at)), Date.now()) }) : q.data ? t('source.notSet', { source: 'mail' }) : '')
  if (!q.data) return q.error ? <Empty>{q.error}</Empty> : <Skeleton rows={3} />
  if (!q.data.accounts.length) return <Empty>{t('widget.noMail')}</Empty>

  const { counts, top } = q.data.digest
  const by = new Map<string, { n: number; unread: number }>()
  for (const c of counts) {
    const was = by.get(c.category) ?? { n: 0, unread: 0 }
    by.set(c.category, { n: was.n + c.n, unread: was.unread + c.unread })
  }
  const items = [...by].map(([id, c]) => ({ id, name: tx(`mail.category.${id}`, id), value: c.n, note: t('widget.mailUnread', { count: c.unread }) }))
  const name = (id: string) => q.data!.accounts.find((a) => a.id === id)?.name ?? id
  return (
    <Frame
      value={number(counts.reduce((n, c) => n + c.unread, 0))} label={t('widget.mailUnreadWord')} note={t('widget.mailTop', { count: top.length })}
      chart={() => (items.some((i) => i.value) ? <Treemap items={items} label={t('widget.mailLabel')} /> : <Empty>{t('widget.mailQuiet')}</Empty>)}
      list={top.length ? (
        <Scroll label={t('widget.mailNeeds')}>
          <ul className="mini">
            {top.map((m) => (
              <li key={`${m.account}/${m.thread}`}>
                <Button type="button" className="link" onClick={() => go('/mail')}><span className="cut">{visible(m.subject)}</span></Button>
                <Status s={m.level === 'urgent' ? 'danger' : 'warn'} label={shorten(name(m.account), 16)} />
              </li>
            ))}
          </ul>
        </Scroll>
      ) : <Empty>{t('widget.mailQuiet')}</Empty>}
    />
  )
}

export function JevWidget({ setSource }: Live) {
  const q = useLive<JevView>('/api/m/jev/list')
  useSource(setSource, q.data ? sourceFresh(q.data.sources, 'jev', Date.now()) : '')
  if (!q.data) return q.error ? <Empty>{q.error}</Empty> : <Skeleton rows={2} />
  if (!q.data.configured) return <Empty>{t('widget.noJev')}</Empty>
  const { today, caps } = q.data
  const byDay = new Map<string, number>()
  for (const d of q.data.days) byDay.set(d.day, (byDay.get(d.day) ?? 0) + d.calls)
  const rows = [...byDay].sort(([a], [b]) => a.localeCompare(b)).slice(-14).map(([day, value]): TrendRow => ({ date: new Date(`${day}T00:00:00`), value }))
  const used = caps.calls > 0 ? (today.calls / caps.calls) * 100 : 0
  return (
    <Frame
      value={number(today.calls)} label={t('widget.jevCalls', { cap: number(caps.calls) })} note={t('widget.jevUsed', { share: share(used) })} tone={used >= 90 ? 'bad' : used >= 70 ? 'soon' : undefined}
      chart={(_, size) => <Trend rows={rows} name={t('widget.jevCallsWord')} label={t('widget.jevTrendLabel')} format={number} size={size} />}
    />
  )
}

function BoardStages({ id, name, go }: { id: string; name: string; go: GoFn }) {
  const q = useLive<KanbanView>(`/api/m/kanban/boards/${id}`)
  useWords(kanbanWords)
  if (!q.data) return q.error ? <Empty>{q.error}</Empty> : <Skeleton rows={3} />
  const { cards } = q.data
  if (!cards.length) return <Empty>{t('widget.noKanban')}</Empty>
  const stuck = (s: string) => s === 'blocked' || s === 'waiting_input'
  const rank = (s: string) => (s === 'failed' ? 0 : stuck(s) ? 1 : s === 'in_progress' ? 2 : s === 'review' ? 3 : 4)
  const open = cards.filter((c) => c.status !== 'done').sort((a, b) => rank(a.status) - rank(b.status))
  return (
    <Frame
      value={number(cards.filter((c) => c.status !== 'done').length)} label={t('widget.openWord')}
      foot={<Button type="button" className="link" onClick={() => go(`/kanban?b=${encodeURIComponent(id)}`)} aria-label={name}><Name text={name} /></Button>}
      chart={() => <Segments parts={stageParts(cards)} label={t('widget.kanbanLabel')} />}
      list={open.length ? (
        <Scroll label={t('widget.openWord')}>
          <ul className="mini">
            {open.map((c) => (
              <li key={c.id}>
                <Button type="button" className="link" onClick={() => go(`/kanban?b=${encodeURIComponent(id)}&c=${encodeURIComponent(c.id)}`)}><span className="cut">{c.title}</span></Button>
                <Status s={c.status === 'failed' ? 'danger' : stuck(c.status) ? 'warn' : 'off'} label={t(`kanban.status.${c.status}`)} />
              </li>
            ))}
          </ul>
        </Scroll>
      ) : undefined}
    />
  )
}

export function KanbanWidget({ go }: { go: GoFn }) {
  const q = useLive<KanbanBoards>('/api/m/kanban/list')
  if (!q.data) return q.error ? <Empty>{q.error}</Empty> : <Skeleton rows={3} />
  const [board] = q.data.boards.filter((b) => !b.archived_at).sort((a, b) => b.open - a.open || b.cards - a.cards)
  if (!board) return <Empty>{t('widget.noKanban')}</Empty>
  return <BoardStages id={board.id} name={board.name} go={go} />
}

export function RunsWidget({ go }: { go: GoFn }) {
  const q = useLive<KanbanOverview>('/api/m/kanban/runs')
  const runs = useMemo(() => (q.data ? [...q.data.waiting, ...q.data.active, ...q.data.recent].map((r) => ({ from: { id: r.machine || r.machine_name || r.board, name: r.machine_name || r.machine || r.board }, via: r.harness || r.workspace, to: runState(r.state) })) : []), [q.data])
  if (!q.data) return q.error ? <Empty>{q.error}</Empty> : <Skeleton rows={3} />
  if (!runs.length) return <Empty>{t('widget.noRuns')}</Empty>
  const part = (id: RunState, color: string, mark?: RowPart['mark']): RowPart => ({ id, name: t(runName[id]), value: runs.filter((r) => r.to === id).length, color, mark })
  const parts = [part('failed', 'var(--dng)', 'danger'), part('waiting', 'var(--wrn)', 'warn'), part('running', shade(0)), part('done', shade(2)), part('stopped', 'var(--ch-muted)')]
  const { active, waiting } = q.data
  return (
    <Frame
      value={number(active.length + waiting.length)} label={t('widget.runsActive', { active: active.length, waiting: waiting.length })}
      foot={<Button type="button" className="link" onClick={() => go('/kanban/runs')}>{t('widget.seeAll')}</Button>}
      chart={(shape, { w, h }) => (
        <div className="stack">
          <Segments parts={parts} label={t('widget.runsLabel')} />
          {shape === 'large' && w >= 460 && <Flow data={flow(runs.map((r) => [r.from, { id: r.via, name: r.via }, endStep(r.to)]), Math.max(3, Math.min(7, Math.floor((h - 150) / 30))))} label={t('widget.runsLabel')} />}
        </div>
      )}
    />
  )
}

export function T3Widget({ setSource }: Live) {
  const q = useLive<T3>('/api/m/t3/list')
  useSource(setSource, q.data ? sourceFresh(q.data.sources, 't3', Date.now()) : '')
  if (!q.data) return q.error ? <Empty>{q.error}</Empty> : <Skeleton rows={3} />
  const some = q.data.connections.filter((c) => c.threads.length)
  const threads = some.flatMap((c) => c.threads)
  if (!threads.length) return <Empty>{t('widget.noT3')}</Empty>
  const rows = [...some].sort((a, b) => b.threads.length - a.threads.length).map((c): Row => ({ id: c.id, name: c.name, text: number(c.threads.length), parts: threadParts(c.threads) }))
  return (
    <Frame
      value={number(threads.length)} label={t('widget.t3Threads')} note={t('widget.computersCount', { count: some.length })}
      chart={() => <Segments parts={threadParts(threads)} label={t('widget.t3Label')} />}
      list={<Rows rows={rows} label={t('widget.t3Label')} mode="scroll" />}
    />
  )
}

export function ToolsWidget({ go, setSource }: { go: GoFn } & Live) {
  const q = useLive<Tools>('/api/m/tools/list')
  useSource(setSource, q.data ? sourceFresh(q.data.sources, 'tools', Date.now()) : '')
  if (!q.data) return q.error ? <Empty>{q.error}</Empty> : <Skeleton rows={3} />
  const tools = q.data.tools.filter((x) => x.state !== 'gone')
  if (!tools.length) return <Empty>{t('widget.noTools')}</Empty>
  return (
    <Frame
      value={number(tools.length)} label={t('widget.toolsCount')}
      foot={<Button type="button" className="link" onClick={() => go('/tools')}>{t('nav.tools')}</Button>}
      chart={() => <Segments parts={verdictParts(tools)} label={t('widget.toolsLabel')} />}
      list={<Rows rows={toolRows(q.data)} label={t('widget.toolsLabel')} mode="scroll" />}
    />
  )
}

export function HarnessWidget() {
  const q = useLive<KanbanComputers>('/api/m/kanban/harness')
  if (!q.data) return q.error ? <Empty>{q.error}</Empty> : <Skeleton rows={3} />
  const { machines } = q.data
  if (!machines.length) return <Empty>{t('widget.noHarness')}</Empty>
  const rows = machines
    .map((m) => ({ m, s: machineStats(m) }))
    .map(({ m, s }) => ({ m, s, n: s.done + s.active + s.failed + s.stopped }))
    .sort((a, b) => b.n - a.n)
    .map(({ m, s, n }): Row => ({ id: m.id, name: m.name, text: number(n), mark: m.online ? undefined : 'off', note: m.online ? t('widget.axisOnline') : t('widget.offline'), parts: runParts(s) }))
  const online = machines.filter((m) => m.online).length
  return (
    <Frame
      value={`${number(online)}/${number(machines.length)}`} label={t('widget.machinesOnline')} note={t('widget.runsPerMachine')} tone={online ? undefined : 'soon'}
      chart={(shape) => <Rows rows={rows} label={t('widget.harnessLabel')} mode={rowsMode(shape)} />}
    />
  )
}

export function UsageWidget({ setSource }: Live) {
  const q = useLive<Usage>('/api/m/usage/list')
  useWords(usageWords)
  useSource(setSource, q.data ? sourceFresh(q.data.sources, 'usage', Date.now()) : '')
  if (!q.data) return q.error ? <Empty>{q.error}</Empty> : <Skeleton rows={3} />
  const rows = (q.data.configured ? q.data.limits : [])
    .filter((l) => l.used !== null && l.limit > 0)
    .map((l) => ({ l, p: (l.used! / l.limit) * 100 }))
    .sort((a, b) => b.p - a.p)
    .map(({ l, p }): Row => ({ id: l.metric, name: tx(`usage.metric.${l.metric}`, l.metric), value: p, text: share(p), mark: p >= 90 ? 'danger' : p >= 70 ? 'warn' : undefined }))
  if (!rows.length) return <Empty>{t('widget.noUsage')}</Empty>
  return (
    <Frame
      value={rows[0].text} label={rows[0].name} note={t('widget.peakQuota')} tone={rows[0].mark === 'danger' ? 'bad' : rows[0].mark === 'warn' ? 'soon' : undefined}
      dial={(text) => <Dial text={text} bad={rows[0].mark === 'danger'} value={rows[0].value!} marks={[70, 90]} color={rows[0].mark && markColor[rows[0].mark]} label={`${t('widget.usageLabel')}: ${rows[0].name} ${rows[0].text}`} />}
      chart={(shape) => <Rows rows={rows} max={100} label={t('widget.usageLabel')} mode={rowsMode(shape)} />}
    />
  )
}

const RISKS = ['leaked', 'reused', 'weak', 'old', 'plain_http', 'no_totp'] as const
export function VaultWidget({ setSource }: Live) {
  const q = useLive<Vault>('/api/m/vault/list')
  useSource(setSource, q.data ? sourceFresh(q.data.sources, 'vault', Date.now()) : '')
  if (!q.data) return q.error ? <Empty>{q.error}</Empty> : <Skeleton rows={3} />
  if (!q.data.checks.length) return <Empty>{t('widget.noVault')}</Empty>
  const totals = vaultTotals(q.data.checks)
  const last = q.data.checks.reduce((a, b) => (b.at > a.at ? b : a))
  const leaked = last.leaked ?? q.data.leaks?.value ?? null
  const rows = RISKS.map((key) => ({ key, v: key === 'leaked' ? leaked : last[key] }))
    .sort((a, b) => Number(b.key === 'leaked' && !!b.v) - Number(a.key === 'leaked' && !!a.v) || (b.v ?? -1) - (a.v ?? -1))
    .map(({ key, v }): Row => ({ id: key, name: t(`vault.${key}`), value: v ?? 0, text: v === null ? t('vault.notChecked') : number(v), mark: key === 'leaked' && v ? 'danger' : undefined }))
  const sum = totals[totals.length - 1].value
  return (
    <Frame
      value={number(sum)} label={t('widget.vaultIssuesWord')} note={t('vault.logins', { count: last.total })} tone={leaked ? 'bad' : sum ? 'soon' : undefined}
      chart={() => <Rows rows={rows} label={t('widget.vaultLabel')} />}
      list={totals.length < 2 ? undefined : <Trend rows={totals} name={t('widget.vaultIssuesWord')} label={t('widget.vaultTrend')} format={number} size={{ w: 0, h: 0 }} />}
    />
  )
}

/** Read once: the log changes with every action, and each read costs the database. */
export function LogsWidget() {
  const [page, setPage] = useState<LogPage | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let alive = true
    api<LogPage>('/api/log?size=60').then((data) => { if (alive) setPage(data) }, (e) => { if (alive) setErr(e.message) })
    return () => { alive = false }
  }, [])
  if (!page) return err ? <Empty>{err}</Empty> : <Skeleton rows={3} />
  const { entries } = page
  if (!entries.length) return <Empty>{t('widget.noLogs')}</Empty>
  const span = Math.max(...entries.map((e) => e.at)) - Math.min(...entries.map((e) => e.at))
  const name = (at: number) => (span > 172_800 ? shortDate(new Date(at * 1000)) : clock(at))
  const count = (level: string, of = entries) => of.filter((e) => e.level === level).length
  const parts = (of: typeof entries): RowPart[] => [
    { id: 'info', name: t('widget.levelInfo'), value: count('info', of), color: 'var(--g1)' },
    { id: 'warn', name: t('widget.levelWarn'), value: count('warn', of), color: 'var(--wrn)', mark: 'warn' },
    { id: 'error', name: t('widget.levelError'), value: count('error', of), color: 'var(--dng)', mark: 'danger' },
  ]
  return (
    <Frame
      value={number(page.total)} label={t('widget.logsWord')} note={t('widget.logsShown', { count: entries.length })}
      chart={(shape, { w }) => {
        const n = Math.max(6, Math.min(24, Math.floor((shape === 'wide' ? w * 0.7 : w) / 30)))
        const cols = buckets(entries.map((e) => e.at), n).map((b) => ({ id: `${b.start}`, label: name(b.start), title: `${name(b.start)} – ${name(b.end)}`, parts: parts(b.items.map((i) => entries[i])) }))
        return <div className="stack"><div className="fill"><Columns columns={cols} label={t('widget.logsLabel')} /></div><Legend parts={parts(entries)} /></div>
      }}
      list={(
        <Scroll label={t('widget.logs')}>
          <ul className="mini">{entries.map((e) => <li key={e.id}><span>{[actionName(e.action), e.target].filter(Boolean).join(': ')}</span><Status s={e.level === 'error' ? 'danger' : e.level === 'warn' ? 'warn' : 'ok'} label={clock(e.at)} /></li>)}</ul>
        </Scroll>
      )}
    />
  )
}
