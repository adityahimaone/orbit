import { send } from '../actions'
import type { PageProps } from '../App'
import { dateTime, pct, status, type Node } from '../format'
import { useLive } from '../live'
import type { Devices as Data, History } from '../types'
import { Picker } from '../ui/picker'
import { Card, Empty, Load, Sources, Spark, Status } from '../ui/kit'
import { Button } from '../ui/button'

const CITIES: [string, number, number][] = [
  ['Jakarta', -6.2, 106.8], ['Singapura', 1.35, 103.8], ['Tokyo', 35.7, 139.7], ['Hong Kong', 22.3, 114.2], ['Mumbai', 19.1, 72.9],
  ['Sydney', -33.9, 151.2], ['Frankfurt', 50.1, 8.7], ['London', 51.5, -0.1], ['Amsterdam', 52.4, 4.9], ['New York', 40.7, -74],
  ['Washington DC', 39, -77], ['San Francisco', 37.8, -122.4], ['São Paulo', -23.5, -46.6],
]

function Place({ node }: { node: Node }) {
  const here = CITIES.find(([, lat, lon]) => node.lat !== null && Math.abs(lat - node.lat) < 0.5 && Math.abs(lon - node.lon!) < 0.5)
  const path = `/api/m/devices/places/${encodeURIComponent(node.name)}`
  return (
    <Picker
      label="Lokasi di peta" value={here?.[0] ?? 'none'}
      onChange={(v) => {
        const city = CITIES.find((c) => c[0] === v)
        send(path, city ? 'PUT' : 'DELETE', city && { lat: city[1], lon: city[2] }, 'Lokasi disimpan.')
      }}
      options={[['none', node.lat !== null && !here ? 'Lokasi khusus' : 'Tidak ditampilkan'], ...CITIES.map(([name]) => [name, name] as const)]}
    />
  )
}

export default function Devices({ go, url }: PageProps) {
  const q = useLive<Data>('/api/m/devices/list')
  const history = useLive<History>('/api/history')
  const wanted = new URLSearchParams(url.split('?')[1]).get('n')
  const now = Date.now()

  return (
    <>
      <div className="headline"><div><h1>Perangkat</h1><p className="m">Node tailnet, baca saja.</p></div></div>
      <Load q={q} rows={6}>
        {({ nodes, sources }) => {
          const stale = !!q.error || !sources.some((s) => s.state === 'live')
          const node = nodes.find((n) => n.name === wanted) ?? nodes[0]
          const chart = (key: string, label: string, limit?: number) => (
            <div className="metric">
              <p>{label}</p>
              <Spark className="chart" points={history.data?.[`${key}:${node.name}`]} max={100} limit={limit} label={`Riwayat ${label} ${node.name}`} />
              {!history.data?.[`${key}:${node.name}`] && <p className="m">Belum ada riwayat.</p>}
            </div>
          )
          return (
            <>
              <Sources sources={sources} now={now} />
              <div className="master">
                <Card title="Semua node">
                  {!nodes.length && <Empty>Belum ada perangkat. Cek sumber data di atas.</Empty>}
                  <div className="scroll">
                    <table>
                      <thead><tr><th>Nama</th><th>Status</th><th className="num">Disk</th><th className="num">Memori</th><th className="num">Load</th></tr></thead>
                      <tbody>
                        {nodes.map((n) => (
                          <tr key={n.name} aria-selected={n === node}>
                            <th scope="row"><Button type="button" className="link" onClick={() => go(`/perangkat?n=${encodeURIComponent(n.name)}`)}>{n.name}</Button><span className="m"> {n.os}</span></th>
                            <td><Status s={stale ? 'unknown' : status(n)} /></td>
                            <td className="num">{pct(n.disk_pct)}</td>
                            <td className="num">{pct(n.mem_pct)}</td>
                            <td className="num">{n.load_avg ?? '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
                {node && (
                  <Card title={node.name} note={node.self ? 'server tempat Orbit berjalan' : node.os} actions={<Status s={stale ? 'unknown' : status(node)} />} className="detail">
                    <dl>
                      <dt>Terakhir terlihat</dt><dd>{node.online ? 'online sekarang' : node.last_seen && !node.last_seen.startsWith('0001') ? dateTime(node.last_seen) : '—'}</dd>
                      <dt>Kunci Tailscale habis</dt><dd>{node.key_expiry ? dateTime(node.key_expiry) : '—'}</dd>
                      <dt>Load</dt><dd>{node.load_avg ?? '—'}</dd>
                      </dl>
                    <div className="pad"><Place key={node.name} node={node} /></div>
                    {chart('disk', 'Disk', 90)}
                    {chart('mem', 'Memori')}
                  </Card>
                )}
              </div>
            </>
          )
        }}
      </Load>
    </>
  )
}
