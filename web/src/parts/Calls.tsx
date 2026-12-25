import { useEffect, useState } from 'react'
import { age, type Mark, ms } from '../format'
import { locale, skillsWords, t, tx } from '../i18n'
import { useLive } from '../live'
import type { ToolCall, Tools } from '../types'
import { SearchBox } from '../ui/form'
import { Card, Empty, Load, Status } from '../ui/kit'
import * as Table from '../ui/table'
import { Legend } from '../ui/plot'
import { OrbitScatterChart } from '../ui/viz'

const callMark = (outcome: string): Mark => (outcome === 'ok' ? 'ok' : outcome === 'refused' || outcome === 'needs_approval' ? 'off' : 'danger')
const result = (c: ToolCall) => tx(`agents.outcomes.${c.outcome}`, tx(`tools.error.${c.outcome}`, c.outcome))

function outcomeBucket(outcome: string): 'ok' | 'blocked' | 'error' {
  if (outcome === 'ok') return 'ok'
  if (outcome === 'refused' || outcome === 'needs_approval') return 'blocked'
  return 'error'
}

/** What agents ran lately and how it ended. */
export default function Calls({ data }: { data: Tools }) {
  const calls = useLive<{ calls: ToolCall[] }>('/api/m/tools/calls')
  const [text, setText] = useState('')
  const [, setReady] = useState(0)
  useEffect(() => {
    void skillsWords().then(() => setReady((n) => n + 1))
  }, [])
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
          const sorted = [...shown].sort((a, b) => a.at - b.at)
          const scatterData = sorted.map((c) => {
            const b = outcomeBucket(c.outcome)
            return {
              date: new Date(c.at * 1000),
              ok: b === 'ok' ? c.ms : undefined,
              blocked: b === 'blocked' ? c.ms : undefined,
              error: b === 'error' ? c.ms : undefined,
            }
          })
          const scatterSeries = [
            { key: 'ok', name: tx('agents.outcomes.ok', 'ok'), color: 'var(--g1)', mark: undefined, has: sorted.some((c) => outcomeBucket(c.outcome) === 'ok') },
            { key: 'blocked', name: t('skills.viz.outcomeBlocked'), color: 'var(--wrn)', mark: 'warn' as const, has: sorted.some((c) => outcomeBucket(c.outcome) === 'blocked') },
            { key: 'error', name: t('skills.viz.outcomeError'), color: 'var(--dng)', mark: 'danger' as const, has: sorted.some((c) => outcomeBucket(c.outcome) === 'error') },
          ].filter((s) => s.has)
          return (
            <>
              <div className="toolbar"><SearchBox label={t('mcp.searchCalls')} placeholder={t('mcp.searchCalls')} value={text} onChange={setText} /></div>
              {!shown.length ? <Empty>{t('mcp.noCall')}</Empty> : (
                <>
                  {scatterSeries.length > 0 && (
                    <div className="pageviz">
                      <p className="m">{t('skills.viz.callsTitle')}</p>
                      <OrbitScatterChart
                        data={scatterData}
                        xKey="date"
                        series={scatterSeries}
                        height={200}
                        formatValue={(v) => ms(v)}
                        formatX={(row) => {
                          const dt = row.date instanceof Date ? row.date : new Date()
                          return dt.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })
                        }}
                        label={t('skills.viz.callsAria', { count: shown.length })}
                      />
                      <Legend parts={scatterSeries.map((s) => ({ id: s.key, name: s.name, color: s.color, mark: s.mark, value: sorted.filter((c) => outcomeBucket(c.outcome) === s.key).length }))} />
                    </div>
                  )}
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
                </>
              )}
            </>
          )
        }}
      </Load>
    </Card>
  )
}
