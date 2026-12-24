import { lazy, Suspense, useState } from 'react'
import { send } from '../actions'
import type { PageProps } from '../App'
import { age, dateTime, type Mark } from '../format'
import { t, tx } from '../i18n'
import { useLive } from '../live'
import type { Connection, Machine, Tool, Tools as Data } from '../types'
import Approvals from '../parts/Approvals'
import Agents from '../parts/Agents'
import Machines from '../parts/Machines'
import { Button } from '../ui/button'
import { Check } from '../ui/checkbox'
import { SearchBox } from '../ui/form'
import { Icon } from '../ui/icons'
import { Card, Empty, Load, PageHeader, Segmented, Status } from '../ui/kit'
import * as Table from '../ui/table'

const ConnectionForm = lazy(() => import('../parts/ConnectionForm'))
const ToolDetail = lazy(() => import('../parts/ToolDetail'))

const mark: Record<Tool['verdict'], Mark> = { allow: 'ok', ask: 'unknown', review: 'warn', block: 'off' }
const FILTERS = ['all', 'review', 'allow', 'ask', 'block'] as const
type Filter = (typeof FILTERS)[number]
const matches = (x: Tool, f: Filter) => f === 'all' || (f === 'review' ? x.verdict === 'review' || (x.state === 'new' && !x.forbidden) : x.verdict === f)

function connectionStatus(c: Connection, machines: Machine[]): { s: Mark; label: string } {
  if (!c.enabled) return { s: 'off', label: t('tools.off') }
  const machine = c.machine && machines.find((m) => m.id === c.machine)
  if (machine && !machine.online) return { s: 'danger', label: t(machine.enabled ? 'tools.error.machine_offline' : 'tools.error.machine_off') }
  if (machine && machine.servers.some((o) => o.connection === c.id && o.changed)) return { s: 'warn', label: t('tools.error.server_changed') }
  if (c.error) return { s: 'danger', label: tx(`tools.error.${c.error}`, c.error) }
  return c.ok_at ? { s: 'ok', label: t('tools.connected') } : { s: 'unknown', label: t('status.unknown') }
}

function ToolTable({ tools }: { tools: Tool[] }) {
  const [filter, setFilter] = useState<Filter>('all')
  const [text, setText] = useState('')
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [open, setOpen] = useState('')
  const key = (x: Tool) => `${x.connection}/${x.name}`
  const shown = tools.filter((x) => matches(x, filter) && `${x.name} ${x.description} ${x.connection}`.toLowerCase().includes(text.trim().toLowerCase()))
  // Only what is on screen can be changed, never a hidden selection.
  const usable = shown.filter((x) => x.state !== 'gone' && !x.forbidden)
  const chosen = usable.filter((x) => picked.has(key(x)))
  const detail = tools.find((x) => key(x) === open)
  const many = new Set(tools.map((x) => x.connection)).size > 1

  const rule = async (list: Tool[], policy: Tool['policy'], dangerous?: boolean) => {
    for (const id of new Set(list.map((x) => x.connection))) {
      const mine = list.filter((x) => x.connection === id).map((x) => ({ name: x.name, hash: x.hash }))
      if (!(await send(`/api/m/tools/connections/${id}/tools`, 'PUT', { policy, dangerous, tools: mine }, t('tools.ruled', { count: mine.length })))) return
    }
    setPicked(new Set())
  }

  return (
    <Card title={t('tools.tools')} note={t('tools.toolsNote')}>
      <div className="toolbar">
        <SearchBox label={t('tools.search')} placeholder={t('tools.search')} value={text} onChange={setText} />
        <Segmented label={t('tools.filter')} value={filter} onChange={setFilter} options={FILTERS.map((f) => [f, `${t(`tools.filters.${f}`)} ${tools.filter((x) => matches(x, f)).length}`] as const)} />
      </div>
      {chosen.length > 0 && (
        <div className="toolbar" role="group" aria-label={t('tools.selected', { count: chosen.length })}>
          <strong>{t('tools.selected', { count: chosen.length })}</strong>
          <div className="row">
            {(['allow', 'ask', 'block'] as const).map((p) => <Button key={p} type="button" className="btn small" onClick={() => rule(chosen, p)}>{t(`tools.policy.${p}`)}</Button>)}
          </div>
        </div>
      )}
      {!shown.length ? <Empty>{t('tools.noMatch')}</Empty> : (
        <Table.Table label={t('tools.tools')}>
          <Table.TopRow>
            <Table.Cell className="pick"><Check label={t('tools.selectAll')} checked={usable.length > 0 && chosen.length === usable.length} some={chosen.length > 0} disabled={!usable.length} onChange={(on) => setPicked(new Set(on ? usable.map(key) : []))} /></Table.Cell>
            {[t('common.name'), ...(many ? [t('tools.server')] : []), t('tools.rule'), t('tools.does')].map((c) => <Table.HeadCell key={c}>{c}</Table.HeadCell>)}
          </Table.TopRow>
          <Table.Body>
            {shown.map((x) => (
              <Table.Row key={key(x)} selected={picked.has(key(x))}>
                <Table.Cell className="pick"><Check label={t('tools.select', { name: x.name })} checked={chosen.includes(x)} disabled={x.state === 'gone' || x.forbidden} onChange={(on) => { const next = new Set(picked); if (on) next.add(key(x)); else next.delete(key(x)); setPicked(next) }} /></Table.Cell>
                <Table.RowHead>
                  <Button type="button" className="link" onClick={() => setOpen(key(x))}>{x.name}</Button>
                  {x.dangerous && <span className="chip">{t('tools.dangerous')}</span>}
                  {x.read_only && <span className="chip">{t('tools.readOnly')}</span>}
                </Table.RowHead>
                {many && <Table.Cell className="m">{x.connection}</Table.Cell>}
                <Table.Cell><Status s={mark[x.verdict]} label={t(`tools.verdict.${x.state === 'gone' ? 'gone' : x.state === 'new' && !x.forbidden ? 'new' : x.verdict}`)} /></Table.Cell>
                <Table.Cell className="m does">{x.description}</Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table.Table>
      )}
      {detail && <Suspense fallback={null}><ToolDetail tool={detail} onClose={() => setOpen('')} onRule={(p, dangerous) => rule([detail], p, dangerous)} /></Suspense>}
    </Card>
  )
}

export default function Tools(_: PageProps) {
  const q = useLive<Data>('/api/m/tools/list')
  const [form, setForm] = useState<Connection | 'new' | null>(null)
  const now = Date.now()
  const full = !!q.data && q.data.connections.length >= q.data.max_connections
  return (
    <>
      <PageHeader title={t('tools.title')} lead={t('tools.lead')}>
        <Button type="button" className="primary" disabled={!q.data || full} onClick={() => setForm('new')}><Icon name="plus" size={16} />{t('tools.add')}</Button>
      </PageHeader>
      <Load q={q} rows={6}>
        {(data) => {
          const { connections, tools, vault } = data
          return (
          <>
            <Approvals data={data} />
            {!vault && <p className="note">{t('tools.noVault')}</p>}
            <Card title={t('tools.connections')} note={t('tools.connectionsNote')}>
              {!connections.length ? <Empty>{t('tools.empty')}</Empty> : (
                <ul className="list">
                  {connections.map((c) => {
                    const status = connectionStatus(c, data.machines)
                    const count = tools.filter((x) => x.connection === c.id && x.state !== 'gone').length
                    return (
                      <li key={c.id}>
                        <div>
                          <strong className="status">{c.name}<span className="m"><Status s={status.s} label={status.label} /></span></strong>
                          <p className="m">{t('tools.count', { count })} · {c.ok_at ? t('tools.read', { age: age(c.ok_at, now) }) : t('tools.neverRead')}{c.expires_at ? ` · ${t('tools.expiresOn', { date: dateTime(c.expires_at) })}` : ''}</p>
                          <p className="m">{c.machine ? t('tools.through', { name: data.machines.find((m) => m.id === c.machine)?.name ?? c.machine }) : <code>{c.url}</code>}</p>
                        </div>
                        <div className="row">
                          <Button type="button" className="btn small" disabled={!c.enabled} onClick={() => send(`/api/m/tools/connections/${c.id}/sync`, 'POST', undefined, t('tools.synced'))}><Icon name="sync" size={15} />{t('tools.sync')}</Button>
                          <Button type="button" className="btn small" onClick={() => setForm(c)}>{t('common.edit')}</Button>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </Card>
            <Machines data={data} />
            {(connections.length > 0 || data.agents.length > 0) && <Agents data={data} />}
            {tools.length > 0 && <ToolTable tools={tools} />}
            {form && <Suspense fallback={null}><ConnectionForm connection={form === 'new' ? null : form} vault={vault} onClose={() => setForm(null)} /></Suspense>}
          </>
          )
        }}
      </Load>
    </>
  )
}
