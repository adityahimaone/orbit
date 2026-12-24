import { api } from '../api'
import type { Cloudflare, GitHub, Renewal } from '../useLive'

export function Hosts({ data }: { data: Cloudflare }) {
  if (!data.hosts.length) return <p className="m pad">Belum ada hasil cek yang masih baru.</p>
  return (
    <div className="scroll"><table>
      <thead><tr><th>Hostname</th><th>Jawaban</th><th>Sertifikat</th></tr></thead>
      <tbody>{data.hosts.map((h) => {
        const days = h.cert_expires ? Math.floor((h.cert_expires - Date.now() / 1000) / 86400) : null
        const bad = !h.status || h.status >= 500
        return (
          <tr key={h.name}>
            <th scope="row">{h.name}</th>
            <td><i className={`dot ${bad ? 'danger' : 'ok'}`} />{h.status || 'tidak menjawab'}</td>
            <td>{days !== null && days < 14 && <i className="dot warn" />}{days === null ? '—' : `${days} hari`}</td>
          </tr>
        )
      })}</tbody>
    </table></div>
  )
}

export function Repos({ data }: { data: GitHub }) {
  if (!data.data) return <p className="m pad">Belum ada data GitHub yang masih baru.</p>
  const { prs, repos } = data.data
  return (
    <>
      <ul className="list">
        {!prs.length && <li className="m">Tidak ada PR terbuka.</li>}
        {prs.map((p) => <li key={p.url}><a href={p.url} target="_blank" rel="noreferrer">{p.title}</a><span className="m">{p.repo}</span></li>)}
      </ul>
      <div className="scroll"><table>
        <thead><tr><th>Repo</th><th>Temuan tinggi</th><th>CI</th></tr></thead>
        <tbody>{repos.map((r) => (
          <tr key={r.name}>
            <th scope="row"><a href={r.url} target="_blank" rel="noreferrer">{r.name}</a></th>
            <td>{!!r.alerts && <i className="dot warn" />}{r.alerts ?? '—'}</td>
            <td>{r.ci === 'failure' && <i className="dot danger" />}{r.ci === 'success' ? 'lolos' : r.ci === 'failure' ? 'gagal' : r.ci ?? '—'}</td>
          </tr>
        ))}</tbody>
      </table></div>
    </>
  )
}

const cycles = { once: 'sekali', monthly: 'bulanan', yearly: 'tahunan' }

export function Renewals({ items, edit }: { items: Renewal['items']; edit?: (p: Promise<unknown>) => void }) {
  if (!items.length) return <p className="m pad">Belum ada tanggal yang dicatat.</p>
  return (
    <ul className="list">
      {items.map((i) => (
        <li key={i.id}>
          <span><i className={`dot ${i.days <= 0 ? 'danger' : i.days <= 7 ? 'warn' : 'ok'}`} />{i.name}</span>
          <span className="m">{i.due} ({i.days < 0 ? `lewat ${-i.days} hari` : `${i.days} hari lagi`}), {cycles[i.cycle]}{i.amount && `, ${i.amount}`}</span>
          {edit && (
            <span className="row">
              {i.cycle !== 'once' && <button className="btn" onClick={() => edit(api(`/api/m/renewal/items/${i.id}/renew`, 'POST'))}>Sudah diperpanjang</button>}
              <button className="btn" onClick={() => confirm(`Hapus ${i.name}?`) && edit(api(`/api/m/renewal/items/${i.id}`, 'DELETE'))}>Hapus</button>
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}
