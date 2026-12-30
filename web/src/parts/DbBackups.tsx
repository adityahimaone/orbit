import type { Proof } from '../api'
import { useState } from 'react'
import { send } from '../actions'
import { age, dateTime, fileSize, number, share, type Mark } from '../format'
import { t, tx } from '../i18n'
import { useLive } from '../live'
import type { Db, DbBackup, DbMigration, DbView } from '../types'
import { Button } from '../ui/button'
import { Card, Confirm, Empty, Load, Status } from '../ui/kit'
import StepUp from './StepUp'
import { useLocked } from '../locks'

const mark = (b: DbBackup): [Mark, string] => {
  if (b.status === 'running') return ['unknown', t('db.backup.running')]
  if (b.status === 'failed') return ['danger', t('db.backup.failed', { error: tx(`errors.${b.error}`, b.error) })]
  if (b.status === 'deleted') return ['off', t('db.backup.deleted')]
  if (b.readable === false) return ['danger', t('db.backup.unreadable')]
  return ['ok', t('db.backup.ok')]
}

export function BackupNow({ db, small = true }: { db: Db; small?: boolean }) {
  const [asking, setAsking] = useState(false)
  return (
    <>
      <Button type="button" className={small ? 'btn small' : 'btn'} onClick={() => setAsking(true)}>{t('db.backup.now')}</Button>
      {asking && <Confirm title={t('db.backup.nowTitle', { name: db.name })} text={t('db.backup.nowText')} action={t('db.backup.now')} safe onClose={() => setAsking(false)} onYes={() => { void send(`/api/m/databases/backup/${db.id}`, 'POST', undefined, t('db.backup.started')) }} />}
    </>
  )
}

/** Removing a copy takes a passkey or the PIN every time, unless that lock is off. */
export function DeleteBackup({ backup }: { backup: DbBackup }) {
  const [asking, setAsking] = useState(false)
  const locked = useLocked('databases.backup_delete')
  const remove = async (proof?: Proof) => { setAsking(false); await send(`/api/m/databases/backups/${backup.id}`, 'DELETE', { proof }, t('db.backup.removed')) }
  return (
    <>
      <Button type="button" className="btn small danger" onClick={() => setAsking(true)}>{t('db.backup.delete')}</Button>
      {asking && (locked
        ? <StepUp title={t('db.backup.deleteTitle', { name: backup.target })} text={t('db.backup.deleteText')} onClose={() => setAsking(false)} onProof={remove} />
        : <Confirm title={t('db.backup.deleteTitle', { name: backup.target })} text={t('db.backup.deleteText')} action={t('db.backup.delete')} onClose={() => setAsking(false)} onYes={() => { void remove() }} />)}
    </>
  )
}

export function Backups({ d, now }: { d: DbView; now: number }) {
  const [all, setAll] = useState(false)
  const list = d.backups.filter((b) => all || b.status !== 'deleted')
  const next = Math.min(...d.schedule.map((s) => s.next_at))
  return (
    <Card title={t('db.backup.title')} note={[t('db.backup.every'), d.schedule.length > 0 && t('db.backup.next', { date: dateTime(next) })].filter(Boolean).join(' · ')}>
      {!d.turso && <Empty>{t('db.setup.turso')}</Empty>}
      {d.turso && !list.length && <Empty>{t('db.backup.none')}</Empty>}
      <ul className="list">
        {list.slice(0, all ? 200 : 10).map((b) => {
          const [s, label] = mark(b)
          return (
            <li key={b.id}>
              <div>
                <p><code>{b.target}</code></p>
                <p className="m">{[b.name, t(`db.backup.how.${b.how}`), age(b.at, now), b.status === 'ok' && t('db.backup.counts', { tables: b.tables, rows: number(b.rows) }), b.bytes !== null && fileSize(b.bytes), b.checked && b.status === 'ok' && t('db.backup.checked', { age: age(b.checked, now) })].filter(Boolean).join(' · ')}</p>
                <Status s={s} label={label} />
              </div>
              {(b.status === 'ok' || b.status === 'failed') && <DeleteBackup backup={b} />}
            </li>
          )
        })}
      </ul>
      {(d.backups.length > 10 || d.backups.some((b) => b.status === 'deleted')) && <div className="row end pad"><Button type="button" className="btn small" onClick={() => setAll(!all)}>{t(all ? 'db.backup.fewer' : 'db.backup.all')}</Button></div>}
    </Card>
  )
}

export function Migration({ d, now }: { d: DbView; now: number }) {
  const q = useLive<DbMigration>('/api/m/databases/migration')
  return (
    <Card title={t('db.move.title')} note={t('db.move.note')}>
      <Load q={q} rows={4}>
        {(m) => (
          <div className="pad">
            <p><Status s={m.advice === 'stay' ? 'ok' : 'warn'} label={t(`db.move.advice.${m.advice}`)} /></p>
            <p className="m">{t(`db.move.why.${m.advice}`, { limit: t(`db.move.limit.${m.tight}`), pct: share(m.d1[m.tight]) })}</p>
            <p className="m">{t('db.move.cost')}</p>
            <dl className="facts">
              {(['storage', 'reads', 'writes'] as const).map((k) => <div key={k}><dt>{t(`db.move.limit.${k}`)}</dt><dd>{t('db.move.pair', { d1: share(m.d1[k]), turso: share(m.turso[k]) })}</dd></div>)}
            </dl>
            {m.databases.map((x) => {
              const rows = x.tables.reduce((n, y) => n + y.rows, 0)
              const last = d.backups.find((b) => b.source === x.id && b.status !== 'deleted')
              const good = d.backups.find((b) => b.source === x.id && b.status === 'ok')
              return (
                <div key={x.id}>
                  <h3>{x.name}</h3>
                  <p className="m">{[x.bytes !== null && fileSize(x.bytes), x.readsDay !== null && t('db.move.reads', { n: number(x.readsDay) }), x.writesDay !== null && t('db.move.writes', { n: number(x.writesDay) }), x.tables.length > 0 && t('db.backup.counts', { tables: x.tables.length, rows: number(rows) })].filter(Boolean).join(' · ') || t('db.noData')}</p>
                  <p className="m">{last ? t('db.move.last', { age: age(last.at, now), status: mark(last)[1] }) : t('db.move.noBackup')}</p>
                  <p><Status s={good?.readable ? 'ok' : good ? 'danger' : 'unknown'} label={good?.readable ? t('db.move.ready', { name: good.target }) : good ? t('db.backup.unreadable') : t('db.move.notReady')} /></p>
                  {x.tables.length > 0 && <p className="m">{[...x.tables].sort((a, b) => b.rows - a.rows).slice(0, 8).map((y) => `${y.name} ${number(y.rows)}`).join(' · ')}</p>}
                </div>
              )
            })}
          </div>
        )}
      </Load>
    </Card>
  )
}
