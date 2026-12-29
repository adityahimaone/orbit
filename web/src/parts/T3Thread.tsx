import { useMemo, useState, type FormEvent } from 'react'
import { send } from '../actions'
import { age } from '../format'
import { t, tx } from '../i18n'
import { reload, useLive, useRefresh } from '../live'
import type { T3Connection, T3Detail, T3Thread } from '../types'
import { Button } from '../ui/button'
import { TextArea } from '../ui/form'
import { Confirm, Empty, Load, Status } from '../ui/kit'
import { ExtLink } from '../ui/link'
import { SidePanel } from '../ui/sheet'

const marks = { waiting: 'warn', failed: 'danger', preparing: 'ok', queued: 'ok', starting: 'ok', running: 'ok' } as const
export const active = (status: string) => status === 'waiting' || marks[status as keyof typeof marks] === 'ok'
export const since = (at: string) => age(Date.parse(at) / 1000 || 0, Date.now())

/** `old`: the status is from the last time the computer answered, so it gets no colour. */
export const ThreadStatus = ({ status, old }: { status: string; old?: boolean }) => (
  <Status s={old ? 'unknown' : marks[status as keyof typeof marks] ?? 'off'} label={tx(`t3.state.${status}`, status)} />
)

/** One id for each text, so sending the same request again after an error does not run it twice. */
export const useRequest = (content: string) => useMemo(() => ({ content, id: crypto.randomUUID() }), [content]).id

export function T3ThreadPanel({ connection: c, thread, onClose }: { connection: T3Connection; thread: T3Thread; onClose: () => void }) {
  const path = `/api/m/t3/connections/${c.id}/threads/${encodeURIComponent(thread.id)}`
  const q = useLive<T3Detail>(path)
  // The agent writes on its own computer, so the thread is asked for while it works.
  useRefresh(path, !!q.data && active(q.data.thread.status), 15_000)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [stopping, setStopping] = useState(false)
  const request = useRequest(message)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    if (await send(`${path}/messages`, 'POST', { message, request }, t('t3.sent'))) setMessage('')
    setBusy(false)
  }
  return (
    <SidePanel title={thread.title} onClose={onClose}>
      <Load q={q}>
        {({ thread: now, messages, earlier }) => (
          <>
            <div className="row">
              <ThreadStatus status={now.status} old={!!q.error} />
              <span className="m">{[tx(`t3.mode.${now.mode}`, now.mode), now.model].filter(Boolean).join(' · ')}</span>
              <Button type="button" className="btn small" onClick={() => { void reload() }}>{t('t3.refresh')}</Button>
              {c.can.stop && active(now.status) && <Button type="button" className="btn small" onClick={() => setStopping(true)}>{t('t3.stop')}</Button>}
            </div>
            {now.pr && <p><ExtLink href={now.pr}>{t('t3.pr')}</ExtLink></p>}
            {now.status === 'waiting' && <p className="m warnink">{t('t3.waitingNote')}</p>}
            {earlier && <p className="m">{t('t3.earlier')}</p>}
            {messages.length ? (
              <ol className="messages">
                {messages.map((m) => (
                  <li key={m.id} className={m.from}>
                    <span className="m">{t(`t3.${m.from}`)} · {since(m.at)}</span>
                    <p>{m.text}</p>
                    {m.cut && <span className="m">{t('t3.cut')}</span>}
                  </li>
                ))}
              </ol>
            ) : <Empty>{t('t3.noMessages')}</Empty>}
          </>
        )}
      </Load>
      {c.can.send && (
        <form onSubmit={submit}>
          <TextArea label={t('t3.reply')} placeholder={t('t3.replyHint')} value={message} onChange={setMessage} />
          <div className="row end"><Button type="submit" className="primary" disabled={busy || !message.trim()}>{t('t3.send')}</Button></div>
        </form>
      )}
      {stopping && <Confirm title={t('t3.stopTitle')} text={t('t3.stopText', { name: thread.title })} action={t('t3.stop')} onYes={() => { void send(`${path}/stop`, 'POST', { request: crypto.randomUUID() }, t('t3.stopped')) }} onClose={() => setStopping(false)} />}
    </SidePanel>
  )
}
