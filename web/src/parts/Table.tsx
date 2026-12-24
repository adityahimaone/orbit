import { pct, status, statusLabel, type Node } from '../format'

export function Table({ nodes, stale }: { nodes: Node[]; stale: boolean }) {
  if (!nodes.length) return <p className="m pad">Belum ada perangkat. Cek sumber data di atas dan saklar modul di Pengaturan.</p>
  return (
    <div className="scroll">
      <table>
        <thead><tr><th>Nama</th><th>Status</th><th>Disk</th><th>Memori</th><th>Load</th></tr></thead>
        <tbody>
          {nodes.map((n) => {
            const s = stale ? 'unknown' : status(n)
            return (
              <tr key={n.name}>
                <th scope="row">{n.name}<span className="m"> {n.os}</span></th>
                <td><i className={`dot ${s}`} />{statusLabel[s]}</td>
                <td>{pct(n.disk_pct)}</td>
                <td>{pct(n.mem_pct)}</td>
                <td>{n.load_avg ?? '—'}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
