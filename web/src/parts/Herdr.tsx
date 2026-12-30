import { useEffect, useState } from 'react'
import { api } from '../api'
import { age } from '../format'
import { t, tx } from '../i18n'
import type { HerdrMachine, HerdrSession } from '../types'
import { Button } from '../ui/button'
import { Card, Empty } from '../ui/kit'

const EVERY = 15_000

/**
 * A report changes nothing in the database, so this asks by itself instead of rereading
 * the whole page.
 */
function useHerdr() {
  const [data, setData] = useState<HerdrMachine[]>([])
  const [failed, setFailed] = useState(false)
  const [now, setNow] = useState(Date.now)
  const [retries, setRetries] = useState(0)
  useEffect(() => {
    let on = true
    const read = () => {
      if (document.hidden) return
      api<{ machines: HerdrMachine[] }>('/api/m/kanban/herdr').then(
        (r) => { if (on) { setData(r.machines); setFailed(false); setNow(Date.now()) } },
        () => { if (on) { setFailed(true); setNow(Date.now()) } },
      )
    }
    read()
    const timer = window.setInterval(read, EVERY)
    document.addEventListener('visibilitychange', read)
    return () => { on = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', read) }
  }, [retries])
  return { data, failed, now, retry: () => setRetries((n) => n + 1) }
}

/** A session with the computer it runs on. */
export type BoardSession = HerdrSession & { machine: string; name: string }

/** The sessions that are live right now, for the board. An old report is left out. */
export function useBoardSessions(): BoardSession[] {
  const { data, failed } = useHerdr()
  return failed ? [] : data.filter((m) => m.online).flatMap((m) => m.sessions.map((s) => ({ ...s, machine: m.machine, name: m.name })))
}

/** Claude Code sessions the owner runs by hand in Herdr. Read only. */
export function HerdrSessions() {
  const { data, failed, now, retry } = useHerdr()
  // Nothing to say until a computer shares a folder with Herdr.
  if (!data.length) return null
  return (
    <Card title={t('kanban.herdr.title')}>
      {failed && (
        <p className="pad m" role="alert">
          {t('kanban.herdr.failed')} <Button type="button" className="btn small" onClick={retry}>{t('app.retry')}</Button>
        </p>
      )}
      {data.map((m) => {
        const since = age(m.at, Math.max(now, m.at * 1000))
        const note = !m.online || failed ? 'stale' : m.herdr === 'absent' ? 'absent' : m.sessions.length ? 'note' : 'none'
        return (
          <section key={m.machine}>
            {note === 'none' || note === 'absent' ? <Empty>{t(`kanban.herdr.${note}`, { name: m.name })}</Empty> : <p className="pad m">{t(`kanban.herdr.${note}`, { name: m.name, age: since })}</p>}
            <ul className="list">
              {m.sessions.map((s) => (
                <li key={s.id}>
                  <div>
                    <p>{`${s.folder}${s.branch ? ` · ${s.branch}` : ''}`}</p>
                    <p className="m">
                      {tx(`kanban.herdr.state.${s.state}`, s.state)}
                      {s.kind && ` · ${tx(`kanban.herdr.kind.${s.kind}`, s.kind)}`}
                      {` · ${s.id}`}
                      {s.since > 0 && ` · ${age(s.since, Math.max(now, s.since * 1000))}`}
                      {` · ${s.no_diff ? t('kanban.herdr.noDiff') : t('kanban.herdr.files', { count: s.files.length + s.more })}`}
                    </p>
                    {s.files.slice(0, 8).map((f) => (
                      <p className="m" key={f.path}><code>{f.path}</code> {f.new ? t('kanban.herdr.new') : `+${f.add} −${f.del}`}</p>
                    ))}
                    {s.files.length + s.more > 8 && <p className="m">{t('kanban.herdr.more', { count: s.files.length + s.more - 8 })}</p>}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </Card>
  )
}
