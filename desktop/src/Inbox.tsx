// Every notification of the last 30 days. What still waits stays unread until it is dealt with.
import { call, tell, useDoing } from './api'
import { KINDS } from './Notify'
import type { View } from './types'
import { Button, Icon, IconButton, Notice, Section, Trouble } from './ui'
import { problem, since, w } from './words'
import { useNow } from './Popover'

export function InboxList({ view }: { view: View }) {
  const t = w(), now = useNow(30)
  const { error, run } = useDoing()
  const rows = view.inbox
  if (!rows.length) return <Notice icon="bell" title={t.inboxEmpty} text={t.inboxEmptyText} />
  const icon = new Map(KINDS)
  return (
    <Section title={t.last30} side={rows.some((r) => !r.read) ? <Button small tone="ghost" onClick={() => tell('inbox_read')}>{t.readAll}</Button> : undefined}>
      <Trouble text={error && problem(error)} />
      {rows.slice(0, 50).map((r) => (
        <div className={`row inbox${r.read ? ' seen' : ''}`} key={r.id}>
          <span className={r.missed ? 'wrn' : ''}><Icon name={icon.get(r.kind) ?? 'bell'} size={17} /></span>
          <button type="button" className="words plain" onClick={() => run('open', () => call('inbox_open', { id: r.id }))}>
            <span className="t">{r.title}</span>
            <span className="n">{[r.missed ? t.missed : r.read ? '' : t.unread, r.body, t.ago(since(r.at, now))].filter(Boolean).join(' · ')}</span>
          </button>
          {!r.read && <IconButton label={t.markRead} icon="okay" onClick={() => tell('inbox_read', { id: r.id })} />}
        </div>
      ))}
    </Section>
  )
}
