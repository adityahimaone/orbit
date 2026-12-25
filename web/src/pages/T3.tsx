import { useState } from 'react'
import { reason } from '../api'
import type { PageProps } from '../App'
import { age, number } from '../format'
import { t } from '../i18n'
import { useLive } from '../live'
import { Copy } from '../parts/Copy'
import { T3Projects, T3Start } from '../parts/T3Forms'
import { active, since, T3ThreadPanel, ThreadStatus } from '../parts/T3Thread'
import { threadParts } from '../parts/summaries'
import type { T3 as Data, T3Connection, T3Thread } from '../types'
import { Brand } from '../ui/brand'
import { Button } from '../ui/button'
import { Card, Empty, Load, PageHeader, Sources } from '../ui/kit'
import { ExtLink, NavLink } from '../ui/link'
import * as Table from '../ui/table'
import { type Row, Rows, Segments } from '../ui/plot'

const SIGN_IN = 'orbit-link sign-in t3code\norbit-link install'
/** Older than this and a status says little about now. The source is read every 2 minutes. */
const OLD = 900
/** What waits for the owner first, then what runs, then the latest. */
const weight = (s: string) => (s === 'waiting' ? 0 : active(s) ? 1 : 2)
const order = (a: T3Thread, b: T3Thread) => weight(a.status) - weight(b.status) || b.updated.localeCompare(a.updated)

function Setup({ go }: { go: PageProps['go'] }) {
  return (
    <Card title={t('t3.setupTitle')} note={t('t3.setupLead')} actions={<NavLink className="aslink btn" to="/tools/computers" go={go}>{t('t3.openHub')}</NavLink>}>
      <div className="pad">
        <ol className="steps"><li>{t('t3.setup1')}</li><li>{t('t3.setup2')}</li><li>{t('t3.setup3')}</li></ol>
        <Copy text={SIGN_IN} label={t('t3.terminal')} />
      </div>
    </Card>
  )
}

function Computer({ c, hub, max, left }: { c: T3Connection; hub: boolean; max: number; left: number }) {
  const [open, setOpen] = useState<'projects' | 'start' | null>(null)
  const [thread, setThread] = useState<T3Thread | null>(null)
  const usable = hub && c.enabled
  const old = !usable || !!c.error || Date.now() / 1000 - c.at > OLD
  const read = c.at ? t('t3.read', { age: age(c.at, Date.now()) }) : t('t3.neverRead')
  return (
    <Card
      title={c.name}
      note={!c.enabled ? t('t3.off') : c.error ? (c.at ? t('t3.old', { age: age(c.at, Date.now()), reason: reason(c.error) }) : reason(c.error)) : c.projects.length ? read : undefined}
      actions={usable && (
        <div className="row">
          {c.can.projects && <Button type="button" className="btn" onClick={() => setOpen('projects')}>{t('t3.choose')}</Button>}
          {c.can.start && !!c.projects.length && <Button type="button" className="primary" onClick={() => setOpen('start')}>{t('t3.start')}</Button>}
        </div>
      )}
    >
      {!c.projects.length ? <Empty>{t('t3.none')}</Empty> : !c.threads.length ? <Empty>{c.at ? t('t3.noThreads') : t('t3.neverRead')}</Empty> : (
        <Table.Table label={c.name}>
          <Table.Head columns={[t('t3.thread'), t('t3.status'), t('t3.project'), t('t3.updated'), { text: t('t3.pr'), hidden: true }]} />
          <Table.Body>
            {[...c.threads].sort(order).map((x) => (
              <Table.Row key={x.id}>
                <Table.RowHead>{usable && c.can.read ? <Button type="button" className="textlink" onClick={() => setThread(x)}>{x.title}</Button> : x.title}</Table.RowHead>
                <Table.Cell><ThreadStatus status={x.status} old={old} /></Table.Cell>
                <Table.Cell>{c.projects.find((p) => p.id === x.project)?.title}</Table.Cell>
                <Table.Cell>{since(x.updated)}</Table.Cell>
                <Table.Cell>{x.pr && <ExtLink href={x.pr}>{t('t3.pr')}</ExtLink>}</Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table.Table>
      )}
      {open === 'projects' && <T3Projects connection={c} max={max} left={left} onClose={() => setOpen(null)} />}
      {open === 'start' && <T3Start connection={c} onClose={() => setOpen(null)} />}
      {thread && <T3ThreadPanel connection={c} thread={thread} onClose={() => setThread(null)} />}
    </Card>
  )
}

function ThreadSummary({ connections }: { connections: T3Connection[] }) {
  const withThreads = connections.filter((c) => c.threads.length > 0)
  const threads = withThreads.flatMap((c) => c.threads)
  if (!threads.length) return null
  // One computer is compared by project, more than one by computer.
  const [only] = withThreads
  const groups = withThreads.length > 1
    ? withThreads.map((c) => ({ id: c.id, name: c.name, own: c.threads }))
    : [...new Set(threads.map((x) => x.project))].map((id) => ({ id, name: only.projects.find((p) => p.id === id)?.title ?? id, own: threads.filter((x) => x.project === id) }))
  const rows = groups.sort((a, b) => b.own.length - a.own.length).map((g): Row => ({ id: g.id, name: g.name, text: number(g.own.length), parts: threadParts(g.own) }))
  const label = t('t3.viz.aria', { count: threads.length })

  return (
    <Card title={t('t3.viz.title')} note={t('t3.viz.note', { threads: number(threads.length), groups: number(rows.length) })}>
      <div className="pageviz">
        <Segments parts={threadParts(threads)} label={label} />
        {rows.length > 1 && <Rows rows={rows} label={label} mode="flow" limit={10} />}
      </div>
    </Card>
  )
}

/** T3 Code on the owner's computers, reached through the MCP hub. */
export default function T3({ go }: PageProps) {
  const q = useLive<Data>('/api/m/t3/list')
  return (
    <>
      <PageHeader title={<><Brand app="t3code" />{t('nav.t3')}</>} lead={t('t3.lead')} />
      <Load q={q}>
        {({ hub, max, sources, connections }) => {
          const chosen = connections.reduce((n, c) => n + c.projects.length, 0)
          return (
            <>
              {chosen > 0 && <Sources sources={sources} now={Date.now()} />}
              {!hub && <p className="banner">{t('t3.hubOff')}</p>}
              <ThreadSummary connections={connections} />
              {connections.map((c) => <Computer key={c.id} c={c} hub={hub} max={max} left={max - chosen + c.projects.length} />)}
              {!connections.length && <Setup go={go} />}
            </>
          )
        }}
      </Load>
    </>
  )
}
