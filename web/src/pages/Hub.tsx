import { Meter, MeterIndicator, MeterTrack } from '@ui-sdk/react/meter'
import { lazy, Suspense, useState, type ReactNode } from 'react'
import { send } from '../actions'
import type { PageProps } from '../App'
import { actionName, age, appMark, attentionDetail, attentionTitle, certDays, dateTime, itemPath, moduleName, ms, number, pct, rank, status, type Item, type Mark, type SourceState, visible } from '../format'
import { t } from '../i18n'
import { useLive } from '../live'
import type { Widget } from '../layout'
import { Surface } from '../parts/Surface'
import { Widgets, type Body } from '../parts/Widgets'
import type { Apps, Cloudflare, Devices, Event, GitHub, History, Renewals, Snoozed, DbView, JevView, MailView } from '../types'
import { Button } from '../ui/button'
import { Chevrons } from '../ui/chevrons'
import { SearchBox } from '../ui/form'
import { Icon } from '../ui/icons'
import { Card, Dot, Empty, ErrorState, Skeleton, Spark, Status } from '../ui/kit'
import { ExtLink } from '../ui/link'
import { Pager } from '../ui/pager'
import { Scroll } from '../ui/scroll'
import * as Table from '../ui/table'

const Scene = lazy(() => import('../parts/Scene'))
const Globe = lazy(() => import('../parts/Globe'))

type View = 'all' | 'apps' | 'devices' | 'cloudflare' | 'github' | 'renewal' | 'jev' | 'mail' | 'databases'

// Most widgets repeat what the grid and the list already say, so a new browser starts with two. Edit widgets adds the rest.
const SHOWN = ['activity', 'disk']
const w = (id: string, wide: 1 | 2 = 1, h: 1 | 2 = 1): Widget => ({ id, w: wide, h, hidden: !SHOWN.includes(id) })
const DEFAULTS = [w('apps', 2), w('disk', 2), w('tls'), w('next'), w('bars'), w('github', 2), w('activity', 1, 2), w('memory'), w('deploys', 2), w('databases', 2), w('mail', 2), w('jev')]
const owner: Record<string, View> = { apps: 'apps', disk: 'devices', bars: 'devices', memory: 'devices', tls: 'cloudflare', deploys: 'cloudflare', github: 'github', next: 'renewal', activity: 'all', jev: 'jev', mail: 'mail', databases: 'databases' }

type Line = { name: string; module: string; mark: Mark; status: string; at: number; value: string; to: string }

/** "live" data age, or the honest reason there is none. */
function from(sources: SourceState[] | undefined, id: string, now: number) {
  const s = sources?.find((x) => x.source === id)
  if (!s) return t('source.notSet', { source: id })
  return `${id}, ${age(s.ok_at, now)}${s.state === 'stale' ? ` (${t('source.stale')})` : ''}`
}

const days = (count: number) => t('hub.days', { count })
const dueIn = (count: number) => (count < 0 ? t('hub.overdue', { count: -count }) : days(count))

const itemPlace = (i: Item) => (i.code === 'agents_paused' ? t('nav.settings') : moduleName(i.module))

export default function Hub({ go, url }: PageProps) {
  const [view, setView] = useState<View>('all')
  const [edit, setEdit] = useState(() => url.includes('edit=1'))
  const [showSnoozed, setShowSnoozed] = useState(false)
  const [query, setQuery] = useState('')
  const [byName, setByName] = useState(false)
  const [page, setPage] = useState(1)
  const attention = useLive<Item[]>('/api/attention')
  const snoozed = useLive<Snoozed[]>('/api/attention/snoozed')
  const apps = useLive<Apps>('/api/m/apps/list')
  const devices = useLive<Devices>('/api/m/devices/list')
  const cf = useLive<Cloudflare>('/api/m/cloudflare/list')
  const gh = useLive<GitHub>('/api/m/github/list')
  const renewals = useLive<Renewals>('/api/m/renewal/list')
  const history = useLive<History>('/api/history')
  const activity = useLive<Event[]>('/api/activity')
  const jev = useLive<JevView>('/api/m/jev/list').data
  const mail = useLive<MailView>('/api/m/mail/list').data
  const databases = useLive<DbView>('/api/m/databases/list').data

  const items = attention.data
  if (!items) return attention.error ? <ErrorState message={attention.error} /> : <Skeleton rows={6} />

  const now = Date.now()
  const h = history.data ?? {}
  const nodes = devices.data?.nodes ?? []
  const limit = devices.data?.disk_limit ?? 90
  const stale = !!devices.error || !(devices.data?.sources ?? []).some((s) => s.state === 'live')
  const hosts = cf.data?.hosts ?? []
  const repos = gh.data?.data?.repos ?? []
  const prs = gh.data?.data?.prs ?? []
  const dues = renewals.data?.items ?? []
  const watched = (apps.data?.monitors ?? []).filter((m) => m.state !== 'paused').sort((a, b) => rank[appMark[a.state]] - rank[appMark[b.state]] || a.position - b.position)
  const online = nodes.filter((n) => n.online).length
  const nextDue = dues[0]
  const certs = hosts.filter((x) => x.cert_expires).sort((a, b) => a.cert_expires - b.cert_expires)
  const measured = nodes.filter((n) => n.disk_pct !== null).sort((a, b) => b.disk_pct! - a.disk_pct!)
  const fullest = measured[0]
  const urgent = items.filter((i) => i.severity === 'danger').length

  const list = <T,>(data: T[], height: 1 | 2, render: (x: T) => ReactNode, empty: string) =>
    data.length ? <ul className="mini">{data.slice(0, height === 2 ? 10 : 3).map(render)}</ul> : <Empty>{empty}</Empty>

  const bars = (pick: 'disk_pct' | 'mem_pct', height: 1 | 2) =>
    measured.length ? (
      <ul className="bars">
        {nodes.filter((n) => n[pick] !== null).slice(0, height === 2 ? 8 : 4).map((n) => (
          <li key={n.name}><span>{n.name}</span><Meter className="meter" value={n[pick]!} aria-label={n.name} data-level={n[pick]! >= (pick === 'disk_pct' ? limit : 90) ? 'high' : undefined}><MeterTrack><MeterIndicator /></MeterTrack></Meter><span>{pct(n[pick])}</span></li>
        ))}
      </ul>
    ) : <Empty>{t('widget.noFresh')}</Empty>

  const widgets: Record<string, Body> = {
    apps: {
      title: t('nav.apps'), source: from(apps.data?.sources, 'probes', now),
      body: (x) => !watched.length ? <Empty>{t('widget.noApps')}</Empty> : (
        <div className="split">
          <div><p className={`big${watched.some((m) => m.state === 'down') ? ' bad' : ''}`}>{watched.some((m) => m.state === 'unknown') && watched.every((m) => m.state === 'unknown') ? '—' : `${number(watched.filter((m) => m.state === 'up').length)}/${number(watched.length)}`}</p><p className="m">{t('widget.appsUp')}</p></div>
          {list(watched, x.h, (m) => (
            <li key={m.id}><Button type="button" className="link" onClick={() => go(`/apps?a=${m.id}`)}>{m.name}</Button><Status s={appMark[m.state]} label={m.state === 'up' ? ms(m.ms) : t(`apps.state.${m.state}`)} /></li>
          ), t('widget.noApps'))}
        </div>
      ),
    },
    disk: {
      title: fullest ? t('widget.diskOf', { name: fullest.name }) : t('widget.disk'), source: from(devices.data?.sources, 'tailmon', now),
      body: () => fullest ? (
        <>
          <p className={`big${fullest.disk_pct! >= limit ? ' bad' : ''}`}>{pct(fullest.disk_pct)}</p>
          <Spark className="chart" points={h[`disk:${fullest.name}`]} max={100} limit={limit} label={t('widget.diskHistory', { name: fullest.name, limit })} />
        </>
      ) : <Empty>{t('widget.noDisk')}</Empty>,
    },
    tls: {
      title: t('widget.tls'), source: from(cf.data?.sources, 'uptime', now),
      body: (x) => x.h === 2 || x.w === 2
        ? list(certs, x.h, (c) => <li key={c.name}><span>{c.name}</span><span>{days(certDays(c.cert_expires, now)!)}</span></li>, t('widget.noCheck'))
        : certs[0] ? <><p className={`big${certDays(certs[0].cert_expires, now)! < (cf.data?.cert_notice ?? 14) ? ' soon' : ''}`}>{days(certDays(certs[0].cert_expires, now)!)}</p><p className="m">{certs[0].name}</p></> : <Empty>{t('widget.noCheck')}</Empty>,
    },
    next: {
      title: t('widget.next'), source: t('source.manual'),
      body: (x) => x.h === 2 || x.w === 2
        ? list(dues, x.h, (d) => <li key={d.id}><span>{d.name}</span><span>{dueIn(d.days)}</span></li>, t('widget.noDate'))
        : nextDue ? <><p className={`big${nextDue.days <= 7 ? ' soon' : ''}`}>{dueIn(nextDue.days)}</p><p className="m">{nextDue.name}</p></> : <Empty>{t('widget.noDate')}</Empty>,
    },
    bars: { title: t('widget.bars'), source: from(devices.data?.sources, 'tailmon', now), body: (x) => bars('disk_pct', x.h) },
    memory: { title: t('widget.memory'), source: from(devices.data?.sources, 'tailmon', now), body: (x) => bars('mem_pct', x.h) },
    github: {
      title: t('nav.github'), source: from(gh.data?.sources, 'github', now),
      body: (x) => !gh.data?.data ? <Empty>{t('widget.noGithub')}</Empty> : (
        <div className="split">
          <div><p className="big">{number(prs.length)}</p><p className="m">{t('widget.openPrs')}</p></div>
          {list(repos.filter((r) => r.alerts || r.ci === 'failure').concat(repos.filter((r) => !r.alerts && r.ci !== 'failure')), x.h, (r) => (
            <li key={r.name}><ExtLink href={r.url}>{r.name}</ExtLink><span>{r.alerts ? t('hub.findings', { count: r.alerts }) : r.ci === 'failure' ? t('hub.ciFailed') : r.ci === 'success' ? t('hub.ciPassed') : '—'}</span></li>
          ), t('widget.noRepo'))}
        </div>
      ),
    },
    activity: {
      title: t('widget.activity'), source: t('source.records'),
      body: (x) => list(activity.data ?? [], x.h, (e) => (
        <li key={`${e.at}${e.kind}${e.code}${JSON.stringify(e.params)}`}>
          <span>{e.kind === 'audit' ? [actionName(e.code), e.params.target].filter(Boolean).join(': ') : e.kind === 'resolved' ? t('widget.resolved', { title: attentionTitle(e.code, e.params) }) : attentionTitle(e.code, e.params)}</span>
          <span className="m">{age(e.at, now)}</span>
        </li>
      ), t('widget.noActivity')),
    },
    jev: {
      title: t('widget.jevToday'), source: from(jev?.sources, 'jev', now),
      body: () => (jev?.configured ? <><p className="big">{number(jev.today.calls)}</p><p className="m">{t('widget.jevCalls', { cap: number(jev.caps.calls) })}</p></> : <Empty>{t('widget.noJev')}</Empty>),
    },
    mail: {
      // Each mailbox syncs on its own; the oldest one says how fresh this is.
      title: t('widget.mailNeeds'), source: mail?.accounts.length ? t('widget.mailSynced', { age: age(Math.min(...mail.accounts.map((a) => a.synced_at)), now) }) : t('source.notSet', { source: 'mail' }),
      body: (x) => !mail?.accounts.length ? <Empty>{t('widget.noMail')}</Empty> : list(mail.digest.top, x.h, (m) => (
        <li key={`${m.account}/${m.thread}`}><Button type="button" className="link" onClick={() => go('/mail')}>{visible(m.subject)}</Button><Status s={m.level === 'urgent' ? 'danger' : 'warn'} label={mail.accounts.find((a) => a.id === m.account)?.name ?? m.account} /></li>
      ), t('widget.mailQuiet')),
    },
    databases: {
      title: t('widget.dbHealth'), source: from(databases?.sources, 'usage', now),
      body: (x) => {
        const all = (databases?.databases ?? []).filter((d) => !d.hidden)
        const bad = (d: (typeof all)[number]) => d.problems.some((p) => p.severity !== 'info')
        return !all.length ? <Empty>{t('widget.noDb')}</Empty> : (
          <div className="split">
            <div><p className={`big${all.some(bad) ? ' bad' : ''}`}>{number(all.filter((d) => !bad(d)).length)}/{number(all.length)}</p><p className="m">{t('widget.dbOk')}</p></div>
            {list([...all].sort((a, b) => Number(bad(b)) - Number(bad(a)) || b.apps.length - a.apps.length), x.h, (d) => (
              <li key={d.id}><Button type="button" className="link" onClick={() => go(`/databases/${encodeURIComponent(d.id)}`)}>{d.name}</Button><span className="m">{d.apps.length ? t('widget.dbUsed', { apps: d.apps.join(', ') }) : ''}</span><Status s={bad(d) ? 'warn' : 'ok'} label="" /></li>
            ), t('widget.noDb'))}
          </div>
        )
      },
    },
    deploys: {
      title: t('widget.deploys'), source: from(cf.data?.sources, 'cloudflare', now),
      body: (x) => list(cf.data?.account?.workers ?? [], x.h, (d) => <li key={d.name}><span>{d.name}</span><span className="m">{d.deployed_at ? dateTime(d.deployed_at) : '—'}</span></li>, t('widget.noWorkers')),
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
  const snooze = (key: string) => send(`/api/attention/${encodeURIComponent(key)}/snooze`, 'POST', undefined, t('hub.snoozedToast'))
  const headline = items[0] ? attentionTitle(items[0].code, items[0].params) : attention.error ? t('hub.untrusted') : t('hub.allClear')
  const mood: Mark = urgent ? 'danger' : items.length ? 'warn' : attention.error ? 'unknown' : 'ok'

  return (
    <>
      <header className="hero" data-mood={mood}>
        <Suspense fallback={null}><Scene view="hub" satellites={stale ? 0 : online} alarm={mood === 'danger'} /></Suspense>
        <div><span className="tag">{t(`status.${mood}`)}</span></div>
        <h1>{headline}</h1>
        <p>
          {items.length > 1 ? `${t('hub.others', { count: items.length - 1 })} ` : ''}
          {stale ? t('hub.onlineUnknown') : t('hub.online', { online, total: nodes.length })}
        </p>
        <div className="row">
          {items[0] && <Button type="button" className="primary" onClick={() => go(itemPath(items[0]))}>{t('hub.open', { module: itemPlace(items[0]) })}<Chevrons /></Button>}
          <Button type="button" className="white" aria-pressed={edit} onClick={() => setEdit(!edit)}><Icon name="edit" size={16} />{edit ? t('hub.done') : t('hub.editWidgets')}</Button>
        </div>
      </header>
      {attention.error && <ErrorState message={attention.error} stale />}

      <Surface lines={all} view={view} onView={(v) => setView(v as View)} />

      <div className="anchor">
        <div className="attentionwrap">
          <Card title={t('hub.attention')} note={t('hub.attentionNote')} className="attention">
            <Scroll label={t('hub.attention')} className="attentionscroll">
              {!items.length && <Empty>{t('hub.attentionEmpty')}</Empty>}
              {items.map((it) => (
                <div className="item" key={it.key}>
                  <Dot s={it.severity} />
                  <div>
                    <strong>{attentionTitle(it.code, it.params)}</strong>
                    <p className="m">{attentionDetail(it)}</p>
                    <div className="row">
                      <Button type="button" className="btn small" onClick={() => go(itemPath(it))}>{t('hub.open', { module: itemPlace(it) })}</Button>
                      <Button type="button" className="btn small" onClick={() => snooze(it.key)}>{t('hub.snooze')}</Button>
                    </div>
                  </div>
                </div>
              ))}
              {!!snoozed.data?.length && (
                <div className="snoozed">
                  <Button type="button" className="link" aria-expanded={showSnoozed} onClick={() => setShowSnoozed(!showSnoozed)}>{t('hub.snoozedCount', { count: snoozed.data.length })}</Button>
                  {showSnoozed && snoozed.data.map((s) => (
                    <p key={s.key}><span>{attentionTitle(s.code, s.params)}</span><Button type="button" className="btn small" onClick={() => send(`/api/attention/${encodeURIComponent(s.key)}/wake`, 'POST', undefined, t('hub.woken'))}>{t('hub.wake')}</Button></p>
                  ))}
                </div>
              )}
            </Scroll>
          </Card>
        </div>
        <Suspense fallback={<section className="card globe"><div className="well"><Skeleton /></div></section>}><Globe nodes={nodes} stale={stale} limit={limit} /></Suspense>
      </div>

      <Widgets defaults={DEFAULTS} edit={edit} items={Object.fromEntries(Object.entries(widgets).filter(([id]) => view === 'all' || owner[id] === view || owner[id] === 'all'))} />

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
