import { lazy, Suspense } from 'react'
import { api } from '../api'
import { Sources } from '../parts/Sources'
import { Table } from '../parts/Table'
import { useDevices } from '../useDevices'

const Globe = lazy(() => import('../parts/Globe'))

export default function Hub() {
  const { data, error, now, load } = useDevices()
  if (!data) return error ? <p role="alert">{error}</p> : <p className="m">Memuat</p>
  const { items, nodes, sources } = data
  const stale = !!error || sources.every((s) => s.state !== 'live')
  const online = nodes.filter((n) => n.online).length
  return (
    <>
      <header>
        <h1>{items[0]?.title ?? (stale ? 'Data belum bisa dipercaya' : 'Tidak ada yang mendesak')}</h1>
        <p className="m">
          {items.length > 1 ? `${items.length - 1} hal lain bisa menunggu. ` : ''}
          {stale ? 'Jumlah perangkat online tidak diketahui.' : `${online} dari ${nodes.length} perangkat online.`}
        </p>
      </header>
      <Sources sources={sources} now={now} error={error} />
      <div className="anchor">
        <section className="card" aria-label="Butuh perhatian">
          <h2>Butuh perhatian</h2>
          {!items.length && <p className="m pad">Kosong.</p>}
          {items.map((it) => (
            <div className="item" key={it.key}>
              <i className={`dot ${it.severity}`} />
              <div><strong>{it.title}</strong><div className="m">{it.detail}</div></div>
              <button className="btn" onClick={() => api(`/api/attention/${encodeURIComponent(it.key)}/snooze`, 'POST').then(load, load)}>Tunda 24 jam</button>
            </div>
          ))}
        </section>
        <section className="card globe" aria-label="Peta perangkat">
          <Suspense fallback={null}><Globe nodes={nodes} stale={stale} /></Suspense>
        </section>
      </div>
      <section className="card" aria-label="Perangkat">
        <h2>Perangkat</h2>
        <Table nodes={nodes} stale={stale} />
      </section>
    </>
  )
}
