import { useState } from 'react'
import { age, type Mark, ms } from '../format'
import { t, tx } from '../i18n'
import { useLive } from '../live'
import type { ToolCall, Tools } from '../types'
import { SearchBox } from '../ui/form'
import { Card, Empty, Load, Status } from '../ui/kit'
import * as Table from '../ui/table'

const callMark = (outcome: string): Mark => (outcome === 'ok' ? 'ok' : outcome === 'refused' || outcome === 'needs_approval' ? 'off' : 'danger')
const result = (c: ToolCall) => tx(`agents.outcomes.${c.outcome}`, tx(`tools.error.${c.outcome}`, c.outcome))

/** What agents ran lately and how it ended. */
export default function Calls({ data }: { data: Tools }) {
  const calls = useLive<{ calls: ToolCall[] }>('/api/m/tools/calls')
  const [text, setText] = useState('')
  const now = Date.now()
  const names = new Map(data.agents.map((a) => [a.id, a.name]))
  // A colon never occurs in the id of an agent.
  const who = (id: string) => names.get(id) ?? (id.startsWith('view:') ? t('views.one') : id)
  const account = new Map(data.connections.map((c) => [c.id, c.name]))
  return (
    <Card title={t('agents.history')} note={t('agents.historyNote')}>
      <Load q={calls} rows={3}>
        {(d) => {
          const shown = d.calls.filter((c) => `${c.tool} ${c.connection} ${account.get(c.connection) ?? ''} ${who(c.agent)} ${result(c)}`.toLowerCase().includes(text.trim().toLowerCase()))
          if (!d.calls.length) return <Empty>{t('agents.noCalls')}</Empty>
          return (
            <>
              <div className="toolbar"><SearchBox label={t('mcp.searchCalls')} placeholder={t('mcp.searchCalls')} value={text} onChange={setText} /></div>
              {!shown.length ? <Empty>{t('mcp.noCall')}</Empty> : (
                <Table.Table label={t('agents.history')}>
                  <Table.Head columns={[t('agents.tool'), t('agents.outcome'), t('agents.agent'), t('agents.when'), t('agents.took')]} />
                  <Table.Body>
                    {shown.map((c) => (
                      <Table.Row key={c.id}>
                        <Table.RowHead>{c.tool || '—'}{c.connection && <span className="m"> {account.get(c.connection) ?? c.connection}</span>}</Table.RowHead>
                        <Table.Cell><Status s={callMark(c.outcome)} label={result(c)} /></Table.Cell>
                        <Table.Cell className="m">{who(c.agent)}</Table.Cell>
                        <Table.Cell className="m">{age(c.at, now)}</Table.Cell>
                        <Table.Cell className="m">{ms(c.ms)}</Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table.Table>
              )}
            </>
          )
        }}
      </Load>
    </Card>
  )
}
