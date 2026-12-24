import { Sources } from '../parts/Sources'
import { Hosts } from '../parts/views'
import { useLive, type Cloudflare as Data } from '../useLive'

export default function Cloudflare() {
  const { data, error, now } = useLive<Data>('/api/m/cloudflare/list')
  if (!data) return error ? <p role="alert">{error}</p> : <p className="m">Memuat</p>
  const a = data.account
  return (
    <>
      <h1>Cloudflare</h1>
      <Sources sources={data.sources} now={now} error={error} />
      <section className="card"><h2>Situs dan sertifikat</h2><Hosts data={data} /></section>
      {a && (
        <>
          <section className="card pad">
            <h2>Zona</h2>
            <p>{a.zones.map((z) => `${z.name} (${z.status})`).join(', ') || '—'}</p>
          </section>
          <section className="card">
            <h2>Workers</h2>
            <ul className="list">{a.workers.map((w) => <li key={w.name}><span>{w.name}</span><span className="m">deploy terakhir {w.deployed_at ? new Date(w.deployed_at).toLocaleString('id-ID') : '—'}</span></li>)}</ul>
          </section>
          <section className="card pad"><h2>Bucket R2</h2><p>{a.buckets.join(', ') || '—'}</p></section>
        </>
      )}
    </>
  )
}
