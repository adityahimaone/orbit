import { useState } from 'react'
import { toast } from '../actions'
import { api } from '../api'
import { dateTime } from '../format'
import { useLive } from '../live'
import type { Audit as Data } from '../types'
import { Card, Load, Status } from '../ui/kit'
import { Button } from '../ui/button'

const names: Record<string, string> = {
  login: 'Masuk dengan passkey', 'login.denied': 'Login ditolak', logout: 'Keluar', lock: 'Layar dikunci', unlock: 'Dibuka dengan PIN',
  'unlock.denied': 'PIN salah', 'pin.set': 'PIN diganti', 'pin.locked_out': 'PIN salah 5 kali, sesi diakhiri', 'bootstrap.code': 'Kode pendaftaran dibuat',
  'passkey.register': 'Passkey didaftarkan', 'passkey.register.denied': 'Pendaftaran passkey ditolak', 'passkey.rename': 'Passkey diganti nama', 'passkey.delete': 'Passkey dihapus',
  'session.revoke': 'Sesi diputus', 'module.enable': 'Modul dinyalakan', 'module.disable': 'Modul dimatikan', 'module.write': 'Data diubah',
  'attention.snooze': 'Peringatan ditunda', 'attention.wake': 'Peringatan ditampilkan lagi', 'source.refresh': 'Sumber diambil ulang',
}
export const actionName = (a: string) => names[a] ?? a

export default function Audit() {
  const q = useLive<Data>('/api/audit')
  const [older, setOlder] = useState<Data['entries']>([])
  const [end, setEnd] = useState(false)
  return (
    <>
      <div className="headline"><div><h1>Audit</h1><p className="m">Catatan yang hanya bisa ditambah, dirantai dengan hash.</p></div></div>
      <Load q={q} rows={8}>
        {({ entries, intact }) => {
          const all = [...entries, ...older.filter((o) => !entries.some((e) => e.seq === o.seq))]
          const last = all[all.length - 1]?.seq ?? 0
          return (
            <Card title="Kejadian" actions={<Status s={intact ? 'ok' : 'danger'} label={intact ? 'Rantai utuh' : 'Rantai rusak'} />}>
              <div className="scroll">
                <table>
                  <thead><tr><th className="num">No.</th><th>Waktu</th><th>Oleh</th><th>Aksi</th><th>Target</th></tr></thead>
                  <tbody>
                    {all.map((e) => (
                      <tr key={e.seq}>
                        <td className="num m">{e.seq}</td><td>{dateTime(e.at)}</td><td className="m">{e.actor}</td>
                        <th scope="row">{actionName(e.action)}</th><td className="m">{e.target || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {last > 1 && !end && (
                <Button type="button" className="link more" onClick={() => api<Data>(`/api/audit?before=${last}`).then((d) => { setOlder([...older, ...d.entries]); setEnd(d.entries.length < 50) }, (e) => toast(e.message))}>Muat yang lebih lama</Button>
              )}
            </Card>
          )
        }}
      </Load>
    </>
  )
}
