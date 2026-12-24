import { certDays, date, dateTime } from '../format'
import { useLive } from '../live'
import type { Cloudflare as Data } from '../types'
import { Card, Empty, Load, Sources, Status } from '../ui/kit'

export default function Cloudflare() {
  const q = useLive<Data>('/api/m/cloudflare/list')
  const now = Date.now()
  return (
    <>
      <div className="headline"><div><h1>Cloudflare</h1><p className="m">DNS, sertifikat, Workers, dan R2. Baca saja.</p></div></div>
      <Load q={q} rows={6}>
        {({ account, hosts, sources }) => (
          <>
            <Sources sources={sources} now={now} />
            <Card title="Situs dan sertifikat" note="dicek dari Worker Orbit">
              {!hosts.length && <Empty>Belum ada hasil cek. Tambahkan token Cloudflare atau ORBIT_EXTRA_HOSTS.</Empty>}
              <div className="tiles">
                {hosts.map((h) => {
                  const days = certDays(h.cert_expires, now)
                  const down = !h.status || h.status >= 500
                  return (
                    <a key={h.name} className="tile" href={`https://${h.name}`} target="_blank" rel="noreferrer">
                      <strong>{h.name}</strong>
                      <Status s={down ? 'danger' : 'ok'} label={h.status ? `HTTP ${h.status}` : 'Tidak menjawab'} />
                      <Status s={days === null ? 'unknown' : days < 3 ? 'danger' : days < 14 ? 'warn' : 'ok'} label={days === null ? 'Sertifikat tidak diketahui' : `Sertifikat ${days} hari lagi`} />
                    </a>
                  )
                })}
              </div>
            </Card>
            {account && (
              <div className="cols">
                <Card title="Workers" note="deploy terakhir">
                  <ul className="list">
                    {account.workers.map((w) => <li key={w.name}><span>{w.name}</span><span className="m">{w.deployed_at ? dateTime(w.deployed_at) : '—'}</span></li>)}
                  </ul>
                </Card>
                <Card title="Akun">
                  <dl>
                    <dt>Zona</dt><dd>{account.zones.map((z) => `${z.name} (${z.status})`).join(', ') || '—'}</dd>
                    <dt>Bucket R2</dt><dd>{account.buckets.join(', ') || '—'}</dd>
                    <dt>Token Orbit habis</dt><dd>{account.token_expires_on ? date(account.token_expires_on.slice(0, 10)) : 'tidak diatur'}</dd>
                  </dl>
                </Card>
              </div>
            )}
          </>
        )}
      </Load>
    </>
  )
}
