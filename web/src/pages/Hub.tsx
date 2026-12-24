import { lazy, Suspense, type ReactNode } from 'react'
import { api } from '../api'
import type { Item } from '../format'
import { Sources } from '../parts/Sources'
import { Table } from '../parts/Table'
import { Hosts, Renewals, Repos } from '../parts/views'
import { Widgets } from '../parts/Widgets'
import { useLive, type Cloudflare, type Devices, type GitHub, type Renewal } from '../useLive'

const Globe = lazy(() => import('../parts/Globe'))

/** A module can be switched off; then its widget says so instead of failing. */
function body<T>(q: { data: T | null; error: string }, render: (d: T) => ReactNode) {
  if (q.data) return <>{q.error && <p role="alert" className="banner">Data lama. {q.error}</p>}{render(q.data)}</>
  return <p className="m pad">{q.error || 'Memuat'}</p>
}

export default function Hub() {
  const attention = useLive<Item[]>('/api/attention')
  const devices = useLive<Devices>('/api/m/devices/list')
  const cf = useLive<Cloudflare>('/api/m/cloudflare/list')
  const gh = useLive<GitHub>('/api/m/github/list')
  const renewal = useLive<Renewal>('/api/m/renewal/list')

  const items = attention.data
  if (!items) return attention.error ? <p role="alert">{attention.error}</p> : <p className="m">Memuat</p>
  const nodes = devices.data?.nodes ?? []
  const stale = !!devices.error || !(devices.data?.sources ?? []).some((s) => s.state === 'live')
  const snooze = (key: string) => api(`/api/attention/${encodeURIComponent(key)}/snooze`, 'POST').then(attention.load, attention.load)

  return (
    <>
      <header>
        <h1>{items[0]?.title ?? (attention.error ? 'Data belum bisa dipercaya' : 'Tidak ada yang mendesak')}</h1>
        <p className="m">
          {items.length > 1 ? `${items.length - 1} hal lain bisa menunggu. ` : ''}
          {stale ? 'Jumlah perangkat online tidak diketahui.' : `${nodes.filter((n) => n.online).length} dari ${nodes.length} perangkat online.`}
        </p>
      </header>
      <Sources sources={devices.data?.sources ?? []} now={devices.now} error={attention.error} />
      <div className="anchor">
        <section className="card" aria-label="Butuh perhatian">
          <h2>Butuh perhatian</h2>
          {!items.length && <p className="m pad">Kosong.</p>}
          {items.map((it) => (
            <div className="item" key={it.key}>
              <i className={`dot ${it.severity}`} />
              <div><strong>{it.title}</strong><div className="m">{it.detail}</div></div>
              <button className="btn" onClick={() => snooze(it.key)}>Tunda 24 jam</button>
            </div>
          ))}
        </section>
        <section className="card globe" aria-label="Peta perangkat">
          <Suspense fallback={null}><Globe nodes={nodes} stale={stale} /></Suspense>
        </section>
      </div>
      <Widgets items={{
        devices: { title: 'Perangkat', body: body(devices, () => <Table nodes={nodes} stale={stale} />) },
        sites: { title: 'Situs dan sertifikat', body: body(cf, (d) => <Hosts data={d} />) },
        github: { title: 'GitHub', body: body(gh, (d) => <Repos data={d} />) },
        renewal: { title: 'Renewal', body: body(renewal, (d) => <Renewals items={d.items} />) },
      }} />
    </>
  )
}
