import { lazy, Suspense, useState } from 'react'
import { send } from '../actions'
import type { PageProps } from '../App'
import { age, appMark, attentionTitle, certDays, moduleName, ms, number, pct, rank, status, type Item, type Mark, type SourceState } from '../format'
import { quoteKey, timeSlot } from '../greeting'
import { t } from '../i18n'
import type { Widget, WidgetCols, WidgetRows } from '../layout'
import { useLive } from '../live'
import {
  ActivityWidget, AppsWidget, DatabasesWidget, DeploysWidget, DeviceBarsWidget, DiskWidget, GitHubWidget, HarnessWidget, JevWidget, KanbanWidget, LogsWidget, MailWidget, NextWidget, RunsWidget,
  sourceFresh, T3Widget, TlsWidget, ToolsWidget, UsageWidget, VaultWidget,
} from '../parts/HubWidgets'
import { IssuesWidget } from '../parts/IssuesWidget'
import { Surface } from '../parts/Surface'
import { Widgets, type Body } from '../parts/Widgets'
import type { Apps, Cloudflare, Devices, Event, GitHub, History, Renewals, Snoozed } from '../types'
import { Button } from '../ui/button'
import { Chevrons } from '../ui/chevrons'
import { SearchBox } from '../ui/form'
import { Icon } from '../ui/icons'
import { Card, Dot, Empty, ErrorState, Skeleton, Status } from '../ui/kit'
import { Pager } from '../ui/pager'
import { Scroll } from '../ui/scroll'
import * as Table from '../ui/table'

const Scene = lazy(() => import('../parts/Scene'))
const Globe = lazy(() => import('../parts/Globe'))
const Topology = lazy(() => import('../parts/Topology'))

type View =
  | 'all'
  | 'apps'
  | 'devices'
  | 'cloudflare'
  | 'github'
  | 'renewal'
  | 'jev'
  | 'mail'
  | 'databases'
  | 'kanban'
  | 'runs'
  | 't3'
  | 'tools'
  | 'harness'
  | 'usage'
  | 'vault'
  | 'logs'

// A fresh Hub fills four columns without a hole. The other widgets are in "Edit widgets", and a hidden widget never
// asks the server for its data.
const w = (id: string, wide: WidgetCols, hidden = false, high: WidgetRows = 1): Widget => ({ id, w: wide, h: high, hidden })
const DEFAULTS: Widget[] = [
  w('issues', 4), w('topology', 4, false, 3), w('apps', 2), w('disk', 2), w('runs', 2), w('github', 2), w('tls', 1), w('next', 1), w('bars', 1), w('activity', 1),
  w('memory', 1, true), w('deploys', 2, true), w('databases', 2, true), w('mail', 2, true), w('jev', 1, true), w('kanban', 2, true), w('t3', 1, true),
  w('tools', 2, true), w('harness', 2, true), w('usage', 2, true), w('vault', 2, true), w('logs', 2, true),
  w('map', 4, false, 3),
]

const owner: Record<string, View> = {
  issues: 'all',
  apps: 'apps',
  disk: 'devices',
  bars: 'devices',
  memory: 'devices',
  tls: 'cloudflare',
  deploys: 'cloudflare',
  github: 'github',
  next: 'renewal',
  activity: 'all',
  jev: 'jev',
  mail: 'mail',
  databases: 'databases',
  kanban: 'kanban',
  runs: 'runs',
  t3: 't3',
  tools: 'tools',
  harness: 'harness',
  usage: 'usage',
  vault: 'vault',
  logs: 'logs',
  map: 'all',
  topology: 'all',
}

type Line = { name: string; module: string; mark: Mark; status: string; at: number; value: string; to: string }

const days = (count: number) => t('hub.days', { count })
const dueIn = (count: number) => (count < 0 ? t('hub.overdue', { count: -count }) : days(count))

export default function Hub({ go, url }: PageProps) {
  const [view, setView] = useState<View>('all')
  const [edit, setEdit] = useState(() => url.includes('edit=1'))
  const [quoteOffset, setQuoteOffset] = useState(0)
  const [query, setQuery] = useState('')
  const [byName, setByName] = useState(false)
  const [page, setPage] = useState(1)
  const prefs = useLive<{ name?: string }>('/api/prefs')
  const attention = useLive<Item[]>('/api/attention')
  const snoozed = useLive<Snoozed[]>('/api/attention/snoozed')
  const apps = useLive<Apps>('/api/m/apps/list')
  const devices = useLive<Devices>('/api/m/devices/list')
  const cf = useLive<Cloudflare>('/api/m/cloudflare/list')
  const gh = useLive<GitHub>('/api/m/github/list')
  const renewals = useLive<Renewals>('/api/m/renewal/list')
  const history = useLive<History>('/api/history')
  const activity = useLive<Event[]>('/api/activity')

  const items = attention.data
  if (!items) return attention.error ? <ErrorState message={attention.error} /> : <Skeleton rows={6} />

  const nowDate = new Date()
  const now = nowDate.getTime()
  const slot = timeSlot(nowDate)
  const qKey = quoteKey(nowDate, quoteOffset)
  const displayName = prefs.data?.name?.trim() ?? ''
  const greetTitle = displayName
    ? t(`hub.greet.${slot}Named`, { name: displayName })
    : t(`hub.greet.${slot}`)

  const h = history.data ?? {}
  const nodes = devices.data?.nodes ?? []
  const limit = devices.data?.disk_limit ?? 90
  const stale = !!devices.error || !(devices.data?.sources ?? []).some((s) => s.state === 'live')
  const hosts = cf.data?.hosts ?? []
  const repos = gh.data?.data?.repos ?? []
  const prs = gh.data?.data?.prs ?? []
  const dues = renewals.data?.items ?? []
  const watched = (apps.data?.monitors ?? [])
    .filter((m) => m.state !== 'paused')
    .sort((a, b) => rank[appMark[a.state]] - rank[appMark[b.state]] || a.position - b.position)
  const online = nodes.filter((n) => n.online).length
  const certs = hosts.filter((x) => x.cert_expires).sort((a, b) => a.cert_expires - b.cert_expires)
  const measured = nodes.filter((n) => n.disk_pct !== null).sort((a, b) => b.disk_pct! - a.disk_pct!)
  const fullest = measured[0]
  const urgent = items.filter((i) => i.severity === 'danger').length
  const issueTone: 'danger' | 'warn' | 'ok' = urgent ? 'danger' : items.length ? 'warn' : 'ok'
  const snooze = (key: string) => send(`/api/attention/${encodeURIComponent(key)}/snooze`, 'POST', undefined, t('hub.snoozedToast'))

  const jumpToIssues = () => {
    const el = document.getElementById('widget-issues')
    if (el) el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' })
  }

  const widgets: Record<string, Body> = {
    issues: {
      title: t('widget.issues'),
      source: t('widget.issuesLive'),
      icon: 'bell',
      tone: issueTone,
      badge: (
        <span className={`ipill ${issueTone}`}>
          {items.length > 0 && <span className={`ibeacon ${issueTone}`} aria-hidden="true" />}
          {items.length > 0 ? t('hub.issuesCount', { count: items.length }) : t('hub.greet.allHealthy')}
        </span>
      ),
      body: () => <IssuesWidget items={items} snoozed={snoozed.data ?? []} go={go} snooze={snooze} />,
    },
    apps: {
      title: t('nav.apps'),
      source: sourceFresh(apps.data?.sources, 'probes', now),
      icon: 'pulse',
      body: () => <AppsWidget watched={watched} go={go} />,
    },
    disk: {
      title: fullest ? t('widget.diskOf', { name: fullest.name }) : t('widget.disk'),
      source: sourceFresh(devices.data?.sources, 'tailmon', now),
      icon: 'dev',
      body: () => <DiskWidget fullest={fullest} points={fullest ? h[`disk:${fullest.name}`] : undefined} limit={limit} />,
    },
    tls: {
      title: t('widget.tls'),
      source: sourceFresh(cf.data?.sources, 'uptime', now),
      icon: 'lock',
      body: () => <TlsWidget certs={certs} notice={cf.data?.cert_notice ?? 14} now={now} />,
    },
    next: {
      title: t('widget.next'),
      source: t('source.manual'),
      icon: 'ren',
      body: () => <NextWidget dues={dues} />,
    },
    bars: {
      title: t('widget.bars'),
      source: sourceFresh(devices.data?.sources, 'tailmon', now),
      icon: 'dev',
      body: () => <DeviceBarsWidget nodes={nodes} metric="disk_pct" limit={limit} go={go} />,
    },
    memory: {
      title: t('widget.memory'),
      source: sourceFresh(devices.data?.sources, 'tailmon', now),
      icon: 'dev',
      body: () => <DeviceBarsWidget nodes={nodes} metric="mem_pct" limit={90} go={go} />,
    },
    github: {
      title: t('nav.github'),
      source: sourceFresh(gh.data?.sources, 'github', now),
      icon: 'git',
      brand: 'github',
      body: () => <GitHubWidget repos={repos} prs={prs} />,
    },
    activity: {
      title: t('widget.activity'),
      source: t('source.records'),
      icon: 'log',
      body: () => <ActivityWidget events={activity.data ?? []} now={now} />,
    },
    deploys: {
      title: t('widget.deploys'),
      source: sourceFresh(cf.data?.sources, 'cloudflare', now),
      icon: 'cloud',
      brand: 'cloudflare',
      body: () => <DeploysWidget workers={cf.data?.account?.workers ?? []} now={now} />,
    },
    databases: {
      title: t('widget.dbHealth'),
      source: t('nav.databases'),
      icon: 'db',
      body: (setSource) => <DatabasesWidget go={go} setSource={setSource} />,
    },
    mail: {
      title: t('widget.mailNeeds'),
      source: t('nav.mail'),
      icon: 'mail',
      body: (setSource) => <MailWidget go={go} setSource={setSource} />,
    },
    jev: {
      title: t('widget.jevToday'),
      source: t('nav.jev'),
      icon: 'jev',
      body: (setSource) => <JevWidget setSource={setSource} />,
    },
    kanban: {
      title: t('widget.kanban'),
      source: t('nav.kanban'),
      icon: 'board',
      body: () => <KanbanWidget go={go} />,
    },
    runs: {
      title: t('widget.runs'),
      source: t('nav.runs'),
      icon: 'pulse',
      body: () => <RunsWidget go={go} />,
    },
    t3: {
      title: t('widget.t3'),
      source: t('nav.t3'),
      icon: 'code',
      brand: 't3code',
      body: (setSource) => <T3Widget setSource={setSource} />,
    },
    tools: {
      title: t('widget.tools'),
      source: t('nav.tools'),
      icon: 'plug',
      body: (setSource) => <ToolsWidget go={go} setSource={setSource} />,
    },
    harness: {
      title: t('widget.harness'),
      source: t('nav.harness'),
      icon: 'dev',
      body: () => <HarnessWidget />,
    },
    usage: {
      title: t('widget.usage'),
      source: t('nav.usage'),
      icon: 'chart',
      brand: 'cloudflare',
      body: (setSource) => <UsageWidget setSource={setSource} />,
    },
    vault: {
      title: t('widget.vault'),
      source: t('nav.vault'),
      icon: 'key',
      brand: 'bitwarden',
      body: (setSource) => <VaultWidget setSource={setSource} />,
    },
    map: {
      title: t('globe.title'),
      source: stale ? t('globe.frozen') : sourceFresh(devices.data?.sources, 'tailscale', now),
      icon: 'dev',
      body: () => <Suspense fallback={<Skeleton />}><Globe nodes={nodes} stale={stale} limit={limit} /></Suspense>,
    },
    topology: {
      title: t('topology.title'),
      source: t('topology.source'),
      icon: 'plug',
      body: () => <Suspense fallback={<Skeleton rows={6} />}><Topology go={go} /></Suspense>,
    },
    logs: {
      title: t('widget.logs'),
      source: t('source.records'),
      icon: 'log',
      body: () => <LogsWidget />,
    },
  }

  const sourceAt = (list: SourceState[] | undefined, id: string) => list?.find((s) => s.source === id)?.ok_at ?? 0
  const all: Line[] = [
    ...watched.map((m): Line => ({ name: m.name, module: 'apps', mark: appMark[m.state], status: t(`apps.state.${m.state}`), at: m.at, value: ms(m.ms), to: `/apps?a=${m.id}` })),
    ...nodes.map((n): Line => {
      const s = stale ? 'unknown' : status(n, limit)
      return { name: n.name, module: 'devices', mark: s, status: t(`status.${s}`), at: sourceAt(devices.data?.sources, 'tailscale'), value: n.disk_pct === null ? '—' : t('hub.diskValue', { value: pct(n.disk_pct) }), to: `/devices?n=${encodeURIComponent(n.name)}` }
    }),
    ...hosts.map((x): Line => {
      const left = certDays(x.cert_expires, now)
      const mark: Mark = !x.status || x.status >= 500 ? 'danger' : left !== null && left < (cf.data?.cert_notice ?? 14) ? 'warn' : 'ok'
      return { name: x.name, module: 'cloudflare', mark, status: x.status ? `HTTP ${x.status}` : t('hub.noAnswer'), at: sourceAt(cf.data?.sources, 'uptime'), value: left === null ? '—' : t('hub.tlsDays', { count: left }), to: '/cloudflare' }
    }),
    ...repos.map((r): Line => {
      const unknown = r.alerts === null && !r.ci
      const quiet = gh.data?.ignored.includes(r.name)
      return { name: r.name, module: 'github', mark: !quiet && (r.ci === 'failure' || r.alerts) ? 'warn' : unknown ? 'unknown' : 'ok', status: r.ci === 'failure' ? t('hub.ciFailed') : r.alerts ? t('hub.hasFindings') : unknown ? t('status.unknown') : t('hub.clean'), at: sourceAt(gh.data?.sources, 'github'), value: r.alerts === null ? '—' : t('hub.findings', { count: r.alerts }), to: '/github' }
    }),
    ...dues.map((d): Line => ({ name: d.name, module: 'renewal', mark: d.days <= 0 ? 'danger' : d.days <= 7 ? 'warn' : 'ok', status: d.days <= 0 ? t('hub.dueNow') : d.days <= 7 ? t('hub.dueSoon') : t('hub.dueOk'), at: 0, value: dueIn(d.days), to: '/renewal' })),
  ]
  const lines = all
    .filter((r) => (view === 'all' || r.module === view) && `${r.name} ${moduleName(r.module)}`.toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => (byName ? 0 : rank[a.mark] - rank[b.mark]) || a.name.localeCompare(b.name))

  const pages = Math.max(1, Math.ceil(lines.length / 15))
  const at = Math.min(page, pages)
  const mood: Mark = urgent ? 'danger' : items.length ? 'warn' : attention.error ? 'unknown' : 'ok'

  return (
    <>
      <header className="hero" data-mood={mood} data-slot={slot}>
        <Suspense fallback={null}><Scene view="hub" satellites={stale ? 0 : online} alarm={mood === 'danger'} /></Suspense>
        <div className="hero-meta">
          <span className="hero-pill">{t(`hub.greet.slot.${slot}`)}</span>
          {items.length > 0 ? (
            <Button type="button" className={`hero-pill ${issueTone}`} onClick={jumpToIssues}>
              <span className={`ibeacon ${issueTone}`} aria-hidden="true" />
              {urgent ? t('hub.greet.jumpCritical', { count: urgent }) : t('hub.greet.jumpIssues', { count: items.length })}
            </Button>
          ) : (
            <span className="hero-pill ok">
              <Dot s="ok" />
              {t('hub.greet.allHealthy')}
            </span>
          )}
        </div>
        <h1>{greetTitle}</h1>
        <div className="hero-quote-row">
          <p key={qKey} className="hero-quote">{t(`hub.greet.quotes.${qKey}`)}</p>
          <Button
            type="button"
            className="hero-shuffle"
            aria-label={t('hub.greet.nextQuote')}
            onClick={() => setQuoteOffset((n) => n + 1)}
          >
            <Icon name="sync" size={14} />
          </Button>
        </div>
        <p className="hero-sub">
          {stale ? t('hub.onlineUnknown') : t('hub.online', { online, total: nodes.length })}
        </p>
        <div className="row">
          <Button type="button" className="white" aria-pressed={edit} onClick={() => setEdit(!edit)}>
            <Icon name="edit" size={16} />
            {edit ? t('hub.done') : t('hub.editWidgets')}
          </Button>
          {!displayName && (
            <Button type="button" className="hero-ghost" onClick={() => go('/settings/general/language')}>
              {t('hub.greet.setName')}
              <Chevrons />
            </Button>
          )}
        </div>
      </header>
      {attention.error && <ErrorState message={attention.error} stale />}

      <Surface lines={all} view={view} onView={(v) => setView(v as View)} />

      <Widgets
        defaults={DEFAULTS}
        edit={edit}
        items={Object.fromEntries(Object.entries(widgets).filter(([id]) => view === 'all' || owner[id] === view || owner[id] === 'all'))}
      />

      <Card
        title={t('hub.sources')} className="all"
        actions={
          <div className="row">
            <SearchBox label={t('hub.searchLabel')} placeholder={t('hub.searchPlaceholder')} value={query} onChange={(v) => { setQuery(v); setPage(1) }} />
            <Button type="button" className="btn" onClick={() => setByName(!byName)}><Icon name="sort" size={16} />{byName ? t('hub.byName') : t('hub.byUrgency')}</Button>
          </div>
        }
      >
        <Table.Table label={t('hub.sources')}>
          <Table.Head columns={[t('hub.colName'), t('hub.colModule'), t('hub.colStatus'), t('hub.colData'), { text: t('hub.colValue'), num: true }]} />
          <Table.Body>
            {lines.slice((at - 1) * 15, at * 15).map((r) => (
              <Table.Row key={`${r.module}:${r.name}`}>
                <Table.RowHead><Button type="button" className="link" onClick={() => go(r.to)}>{r.name}</Button></Table.RowHead>
                <Table.Cell className="m">{moduleName(r.module)}</Table.Cell>
                <Table.Cell><Status s={r.mark} label={r.status} /></Table.Cell>
                <Table.Cell className="m">{r.module === 'renewal' ? t('source.manual') : age(r.at, now)}</Table.Cell>
                <Table.Cell className="num">{r.value}</Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table.Table>
        {!lines.length && <Empty>{t('hub.noMatch')}</Empty>}
        <Pager page={at} pages={pages} onChange={setPage} />
      </Card>
    </>
  )
}
