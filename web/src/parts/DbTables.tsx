import { useEffect, useState } from 'react'
import { api } from '../api'
import { dateTime, number } from '../format'
import { t, tx } from '../i18n'
import type { Db, DbTableList } from '../types'
import { Empty, ErrorState, Skeleton } from '../ui/kit'
import { SidePanel } from '../ui/sheet'

/** Table names and how many rows each has. Never the rows. */
export default function DbTables({ db, onClose }: { db: Db; onClose: () => void }) {
  const [got, setGot] = useState<DbTableList | null>(null)
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    let open = true
    setGot(null)
    api<DbTableList>(`/api/m/databases/tables/${db.id}`)
      .catch((e: Error) => ({ tables: [], error: e.message, at: 0 }))
      .then((r) => { if (open) setGot(r) })
    return () => { open = false }
  }, [db.id, turn])
  return (
    <SidePanel title={t('db.tables.title', { name: db.name })} onClose={onClose}>
      {!got ? <Skeleton rows={6} /> : got.error ? <ErrorState message={tx(`errors.${got.error}`, got.error)} retry={() => setTurn(turn + 1)} /> : !got.tables.length ? <Empty>{t('db.tables.none')}</Empty> : (
        <>
          <p className="m pad">{t(db.backup ? 'db.tables.atBackup' : 'db.tables.counted', { date: dateTime(got.at ?? 0) })}</p>
          <ul className="list">{got.tables.map((x) => <li key={x.name}><code>{x.name}</code><span className="num">{x.rows === null ? '—' : number(x.rows)}</span></li>)}</ul>
        </>
      )}
    </SidePanel>
  )
}
