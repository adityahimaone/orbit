import { Meter, MeterIndicator, MeterTrack } from '@ui-sdk/react/meter'
import { lazy, Suspense, useState } from 'react'
import { send } from '../actions'
import type { PageProps } from '../App'
import { age, certDays, dateTime, localize, modulePath, moduleName, pct, rank, status, type Item, type Mark, type SourceState } from '../format'
import { useLive } from '../live'
import type { Widget } from '../layout'
import { Widgets, type Body } from '../parts/Widgets'
import type { Cloudflare, Devices, Event, GitHub, History, Renewals, Snoozed } from '../types'
import { Icon } from '../ui/icons'
import { Card, Dot, Empty, Segmented, Skeleton, Spark, Status } from '../ui/kit'
import { actionName } from './Audit'
import { Button } from '../ui/button'

const Globe = lazy(() => import('../parts/Globe'))

type View = 'all' | 'devices' | 'cloudflare' | 'github' | 'renewal'
const views = [['all', 'Semua'], ['devices', 'Perangkat'], ['cloudflare', 'Cloudflare'], ['github', 'GitHub'], ['renewal', 'Renewal']] as const

const w = (id: string, wide: 1 | 2 = 1, h: 1 | 2 = 1): Widget => ({ id, w: wide, h, hidden: false })
const DEFAULTS = [w('disk', 2), w('tls'), w('next'), w('bars'), w('github', 2), w('activity', 1, 2), w('memory'), w('deploys', 2)]
const owner: Record<string, View> = { disk: 'devices', bars: 'devices', memory: 'devices', tls: 'cloudflare', deploys: 'cloudflare', github: 'github', next: 'renewal', activity: 'all' }

type Row = { name: string; module: string; mark: Mark; status: string; at: number; value: string; to: string }

/** "live" data age, or the honest reason there is none. */
function from(sources: SourceState[] | undefined, id: string, now: number) {
  const s = sources?.find((x) => x.source === id)
  if (!s) return `${id}, belum diatur`
  return `${id}, ${age(s.ok_at, now)}${s.state === 'stale' ? ' (STALE)' : ''}`
}

export default function Hub({ go, url }: PageProps) {
  const [view, setView] = useState<View>('all')
  const [edit, setEdit] = useState(() => url.includes('edit=1'))
  const [showSnoozed, setShowSnoozed] = useState(false)
  const [query, setQuery] = useState('')
  const [byName, setByName] = useState(false)
  const attention = useLive<Item[]>('/api/attention')
  const snoozed = useLive<Snoozed[]>('/api/attention/snoozed')
  const devices = useLive<Devices>('/api/m/devices/list')
  const cf = useLive<Cloudflare>('/api/m/cloudflare/list')
  const gh = useLive<GitHub>('/api/m/github/list')
  const renewals = useLive<Renewals>('/api/m/renewal/list')
  const history = useLive<History>('/api/history')
  const activity = useLive<Event[]>('/api/activity')

  const items = attention.data
  if (!items) return attention.error ? <p role="alert">{attention.error}</p> : <Skeleton rows={6} />

  const now = Date.now()
  const h = history.data ?? {}
  const nodes = devices.data?.nodes ?? []
  const stale = !!devices.error || !(devices.data?.sources ?? []).some((s) => s.state === 'live')
  const hosts = cf.data?.hosts ?? []
  const repos = gh.data?.data?.repos ?? []
  const prs = gh.data?.data?.prs ?? []
  const dues = renewals.data?.items ?? []
  const online = nodes.filter((n) => n.online).length
  const up = hosts.filter((x) => x.status > 0 && x.status < 500).length
  const nextDue = dues[0]
  const certs = hosts.filter((x) => x.cert_expires).sort((a, b) => a.cert_expires - b.cert_expires)
  const measured = nodes.filter((n) => n.disk_pct !== null).sort((a, b) => b.disk_pct! - a.disk_pct!)
  const fullest = measured[0]

  /** Change since a day ago, only when there is history that old. */
  const delta = (key: string) => {
    const points = h[key]
    if (!points?.length) return ''
    const target = now / 1000 - 86400
    const past = [...points].reverse().find(([t]) => t <= target + 1800 && t >= target - 7200)
    if (!past) return ''
    const d = Math.round(points[points.length - 1][1] - past[1])
    return d ? `${d > 0 ? '+' : ''}${d} dari kemarin` : 'sama dengan kemarin'
  }

  const kpis = [
    { label: 'Perlu tindakan', value: String(items.length), note: `${items.filter((i) => i.severity === 'danger').length} mendesak`, key: 'attention.open', to: '/' },
    { label: 'Perangkat online', value: stale ? '—' : `${online}/${nodes.length}`, note: stale ? 'tidak diketahui' : `${nodes.length - online} tidak online`, key: 'devices.online', to: '/perangkat' },
    { label: 'Situs menjawab', value: hosts.length ? `${up}/${hosts.length}` : '—', note: hosts.length ? 'dicek dari Worker Orbit' : 'belum ada hasil cek', key: 'hosts.up', to: '/cloudflare' },
    { label: 'Tagihan terdekat', value: nextDue ? (nextDue.days < 0 ? `lewat ${-nextDue.days} hari` : `${nextDue.days} hari`) : '—', note: nextDue?.name ?? 'belum ada tanggal', key: '', to: '/renewal' },
  ]

  const list = <T,>(data: T[], height: 1 | 2, render: (x: T) => React.ReactNode, empty: string) =>
    data.length ? <ul className="mini">{data.slice(0, height === 2 ? 10 : 3).map(render)}</ul> : <Empty>{empty}</Empty>

  const bars = (pick: 'disk_pct' | 'mem_pct', height: 1 | 2) =>
    measured.length ? (
      <ul className="bars">
        {nodes.filter((n) => n[pick] !== null).slice(0, height === 2 ? 8 : 4).map((n) => (
          <li key={n.name}><span>{n.name}</span><Meter className="meter" value={n[pick]!} aria-label={n.name} data-level={n[pick]! >= 90 ? 'high' : undefined}><MeterTrack><MeterIndicator /></MeterTrack></Meter><span>{pct(n[pick])}</span></li>
        ))}
      </ul>
    ) : <Empty>Belum ada angka yang masih baru.</Empty>

  const widgets: Record<string, Body> = {
    disk: {
      title: fullest ? `Disk ${fullest.name}` : 'Disk terpenuh', source: from(devices.data?.sources, 'tailmon', now),
      body: () => fullest ? (
        <>
          <p className={`big${fullest.disk_pct! >= 90 ? ' bad' : ''}`}>{pct(fullest.disk_pct)}</p>
          <Spark className="chart" points={h[`disk:${fullest.name}`]} max={100} limit={90} label={`Riwayat disk ${fullest.name}, ambang 90%`} />
        </>
      ) : <Empty>Belum ada angka disk.</Empty>,
    },
    tls: {
      title: 'Sertifikat terdekat', source: from(cf.data?.sources, 'uptime', now),
      body: (x) => x.h === 2 || x.w === 2
        ? list(certs, x.h, (c) => <li key={c.name}><span>{c.name}</span><span>{certDays(c.cert_expires, now)} hari</span></li>, 'Belum ada hasil cek.')
        : certs[0] ? <><p className={`big${certDays(certs[0].cert_expires, now)! < 14 ? ' soon' : ''}`}>{certDays(certs[0].cert_expires, now)} hari</p><p className="m">{certs[0].name}</p></> : <Empty>Belum ada hasil cek.</Empty>,
    },
    next: {
      title: 'Perpanjangan berikutnya', source: 'input manual',
      body: (x) => x.h === 2 || x.w === 2
        ? list(dues, x.h, (d) => <li key={d.id}><span>{d.name}</span><span>{d.days} hari</span></li>, 'Belum ada tanggal.')
        : nextDue ? <><p className={`big${nextDue.days <= 7 ? ' soon' : ''}`}>{nextDue.days} hari</p><p className="m">{nextDue.name}</p></> : <Empty>Belum ada tanggal.</Empty>,
    },
    bars: { title: 'Disk per perangkat', source: from(devices.data?.sources, 'tailmon', now), body: (x) => bars('disk_pct', x.h) },
    memory: { title: 'Memori per perangkat', source: from(devices.data?.sources, 'tailmon', now), body: (x) => bars('mem_pct', x.h) },
    github: {
      title: 'GitHub', source: from(gh.data?.sources, 'github', now),
      body: (x) => !gh.data?.data ? <Empty>Belum ada data GitHub.</Empty> : (
        <div className="split">
          <div><p className="big">{prs.length}</p><p className="m">PR terbuka</p></div>
          {list(repos.filter((r) => r.alerts || r.ci === 'failure').concat(repos.filter((r) => !r.alerts && r.ci !== 'failure')), x.h, (r) => (
            <li key={r.name}><a href={r.url} target="_blank" rel="noreferrer">{r.name}</a><span>{r.alerts ? `${r.alerts} temuan` : r.ci === 'failure' ? 'CI gagal' : r.ci === 'success' ? 'CI lolos' : '—'}</span></li>
          ), 'Tidak ada repo.')}
        </div>
      ),
    },
    activity: {
      title: 'Aktivitas', source: 'catatan Orbit',
      body: (x) => list(activity.data ?? [], x.h, (e) => (
        <li key={`${e.at}${e.kind}${e.title}`}>
          <span>{e.kind === 'audit' ? actionName(e.title) : `${e.kind === 'resolved' ? 'Selesai: ' : ''}${e.title}`}</span>
          <span className="m">{age(e.at, now)}</span>
        </li>
      ), 'Belum ada aktivitas.'),
    },
    deploys: {
      title: 'Deploy Workers', source: from(cf.data?.sources, 'cloudflare', now),
      body: (x) => list(cf.data?.account?.workers ?? [], x.h, (d) => <li key={d.name}><span>{d.name}</span><span className="m">{d.deployed_at ? dateTime(d.deployed_at) : '—'}</span></li>, 'Belum ada data Workers.'),
    },
  }

  const rows: Row[] = [
    ...nodes.map((n): Row => {
      const s = stale ? 'unknown' : status(n)
      return { name: n.name, module: 'devices', mark: s, status: s === 'ok' ? 'Sehat' : s === 'danger' ? 'Bahaya' : s === 'off' ? 'Mati' : 'Tidak diketahui', at: devices.data?.sources[0]?.ok_at ?? 0, value: n.disk_pct === null ? '—' : `disk ${pct(n.disk_pct)}`, to: `/perangkat?n=${encodeURIComponent(n.name)}` }
    }),
    ...hosts.map((x): Row => {
      const days = certDays(x.cert_expires, now)
      const mark: Mark = !x.status || x.status >= 500 ? 'danger' : days !== null && days < 14 ? 'warn' : 'ok'
      return { name: x.name, module: 'cloudflare', mark, status: x.status ? `HTTP ${x.status}` : 'Tidak menjawab', at: cf.data?.sources.find((s) => s.source === 'uptime')?.ok_at ?? 0, value: days === null ? '—' : `TLS ${days} hari`, to: '/cloudflare' }
    }),
    ...repos.map((r): Row => ({ name: r.name, module: 'github', mark: r.ci === 'failure' || r.alerts ? 'warn' : r.alerts === null && !r.ci ? 'unknown' : 'ok', status: r.ci === 'failure' ? 'CI gagal' : r.alerts ? 'Ada temuan' : r.alerts === null && !r.ci ? 'Tidak diketahui' : 'Bersih', at: gh.data?.sources[0]?.ok_at ?? 0, value: r.alerts === null ? '—' : `${r.alerts} temuan`, to: '/github' })),
    ...dues.map((d): Row => ({ name: d.name, module: 'renewal', mark: d.days <= 0 ? 'danger' : d.days <= 7 ? 'warn' : 'ok', status: d.days <= 0 ? 'Jatuh tempo' : d.days <= 7 ? 'Segera' : 'Aman', at: 0, value: `${d.days} hari`, to: '/renewal' })),
  ]
    .filter((r) => (view === 'all' || r.module === view) && `${r.name} ${moduleName[r.module]}`.toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => (byName ? 0 : rank[a.mark] - rank[b.mark]) || a.name.localeCompare(b.name))

  const snooze = (key: string) => send(`/api/attention/${encodeURIComponent(key)}/snooze`, 'POST', undefined, 'Ditunda 24 jam.')
  const headline = items[0]?.title ?? (attention.error ? 'Data belum bisa dipercaya' : 'Tidak ada yang mendesak')

  return (
    <>
      <div className="headline">
        <div>
          <h1>{headline}</h1>
          <p className="m">
            {items.length > 1 ? `${items.length - 1} hal lain bisa menunggu. ` : ''}
            {stale ? 'Jumlah perangkat online tidak diketahui.' : `${online} dari ${nodes.length} perangkat online.`}
          </p>
        </div>
        <Segmented label="Tampilan" value={view} onChange={setView} options={views} />
        <Button type="button" className={edit ? 'primary' : 'btn'} aria-pressed={edit} onClick={() => setEdit(!edit)}><Icon name="edit" size={16} />{edit ? 'Selesai' : 'Atur widget'}</Button>
      </div>
      {attention.error && <p role="alert" className="banner">Gagal memperbarui. Yang tampil data lama. {attention.error}</p>}

      <section className="card kpi" aria-label="Ringkasan">
        {kpis.map((k) => (
          <Button key={k.label} type="button" onClick={() => k.to !== '/' && go(k.to)}>
            <Spark points={h[k.key]} />
            <span className="kpitop"><span>{k.label}</span><span className="m">{delta(k.key)}</span></span>
            <strong>{k.value}</strong>
            <span>{k.note}</span>
          </Button>
        ))}
      </section>

      <div className="anchor">
        <Card title="Butuh perhatian" note="selalu tampil" className="attention">
          {!items.length && <Empty>Kosong. Semua yang Orbit pantau aman.</Empty>}
          {items.map((it, i) => (
            <div className="item" key={it.key}>
              <Dot s={it.severity} />
              <div>
                <strong>{it.title}</strong>
                <p className="m">{localize(it.detail)}</p>
                <div className="row">
                  {i === 0 && <Button type="button" className="primary" onClick={() => go(modulePath[it.module] ?? '/')}>Lihat {moduleName[it.module]}</Button>}
                  <Button type="button" className="btn small" onClick={() => snooze(it.key)}>Tunda</Button>
                </div>
              </div>
            </div>
          ))}
          {!!snoozed.data?.length && (
            <div className="snoozed">
              <Button type="button" className="link" aria-expanded={showSnoozed} onClick={() => setShowSnoozed(!showSnoozed)}>{snoozed.data.length} ditunda</Button>
              {showSnoozed && snoozed.data.map((s) => (
                <p key={s.key}><span>{s.title}</span><Button type="button" className="btn small" onClick={() => send(`/api/attention/${encodeURIComponent(s.key)}/wake`, 'POST', undefined, 'Ditampilkan lagi.')}>Tampilkan</Button></p>
              ))}
            </div>
          )}
        </Card>
        <Suspense fallback={<section className="card globe"><Skeleton /></section>}><Globe nodes={nodes} stale={stale} /></Suspense>
      </div>

      <Widgets defaults={DEFAULTS} edit={edit} items={Object.fromEntries(Object.entries(widgets).filter(([id]) => view === 'all' || owner[id] === view || owner[id] === 'all'))} />

      <Card
        title="Semua sumber" className="all"
        actions={
          <div className="row">
            <label className="filter"><Icon name="search" size={16} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Cari nama atau modul" aria-label="Cari sumber" /></label>
            <Button type="button" className="btn" onClick={() => setByName(!byName)}><Icon name="sort" size={16} />{byName ? 'Nama A-Z' : 'Paling mendesak'}</Button>
          </div>
        }
      >
        <div className="scroll">
          <table>
            <thead><tr><th>Nama</th><th>Modul</th><th>Status</th><th>Data terakhir</th><th className="num">Nilai</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.module}:${r.name}`}>
                  <th scope="row"><Button type="button" className="link" onClick={() => go(r.to)}>{r.name}</Button></th>
                  <td className="m">{moduleName[r.module]}</td>
                  <td><Status s={r.mark} label={r.status} /></td>
                  <td className="m">{r.module === 'renewal' ? 'input manual' : age(r.at, now)}</td>
                  <td className="num">{r.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!rows.length && <Empty>Tidak ada sumber yang cocok.</Empty>}
      </Card>
    </>
  )
}
