import { lazy, Suspense, useState } from 'react'
import { send } from '../actions'
import type { Mark } from '../format'
import { t } from '../i18n'
import type { Tool } from '../types'
import { Button } from '../ui/button'
import { Check } from '../ui/checkbox'
import { SearchBox } from '../ui/form'
import { Card, Empty, Segmented, Status } from '../ui/kit'
import { Pager } from '../ui/pager'
import * as Table from '../ui/table'

const ToolDetail = lazy(() => import('./ToolDetail'))

const mark: Record<Tool['verdict'], Mark> = { allow: 'ok', ask: 'unknown', review: 'warn', block: 'off' }
const FILTERS = ['all', 'review', 'allow', 'ask', 'block'] as const
type Filter = (typeof FILTERS)[number]
const PAGE = 25
const matches = (x: Tool, f: Filter) => f === 'all' || (f === 'review' ? x.verdict === 'review' || (x.state === 'new' && x.verdict === 'ask') : x.verdict === f)

/** The tools of one app or of all, and the rule for each. */
export default function ToolTable({ tools }: { tools: Tool[] }) {
  const [filter, setFilter] = useState<Filter>('all')
  const [text, setText] = useState('')
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [open, setOpen] = useState('')
  const [page, setPage] = useState(1)
  // Set by "Select them": every picked tool has to be on screen before its rule can change.
  const [whole, setWhole] = useState(false)
  const key = (x: Tool) => `${x.connection}/${x.name}`
  const shown = tools.filter((x) => matches(x, filter) && `${x.name} ${x.description} ${x.connection}`.toLowerCase().includes(text.trim().toLowerCase()))
  const pages = Math.max(1, Math.ceil(shown.length / PAGE))
  const at = Math.min(page, pages)
  const rows = whole ? shown : shown.slice((at - 1) * PAGE, at * PAGE)
  const narrow = () => { setPage(1); setWhole(false) }
  // Only what is on screen can be changed, never a hidden selection.
  const usable = rows.filter((x) => x.state !== 'gone' && !x.forbidden)
  const chosen = usable.filter((x) => picked.has(key(x)))
  const detail = tools.find((x) => key(x) === open)
  const many = new Set(tools.map((x) => x.connection)).size > 1

  const rule = async (list: Tool[], policy: Tool['policy'], dangerous?: boolean) => {
    for (const id of new Set(list.map((x) => x.connection))) {
      const mine = list.filter((x) => x.connection === id).map((x) => ({ name: x.name, hash: x.hash }))
      if (!(await send(`/api/m/tools/connections/${id}/tools`, 'PUT', { policy, dangerous, tools: mine }, t('tools.ruled', { count: mine.length })))) return
    }
    setPicked(new Set())
    setWhole(false)
  }

  const readers = tools.filter((x) => x.state === 'new' && x.read_only && !x.forbidden && !x.rule)

  return (
    <Card title={t('tools.tools')} note={t('tools.toolsNote')}>
      <div className="toolbar">
        <SearchBox label={t('tools.search')} placeholder={t('tools.search')} value={text} onChange={(v) => { setText(v); narrow() }} />
        <Segmented label={t('tools.filter')} value={filter} onChange={(v) => { setFilter(v); narrow() }} options={FILTERS.map((f) => [f, `${t(`tools.filters.${f}`)} ${tools.filter((x) => matches(x, f)).length}`] as const)} />
      </div>
      {chosen.length === 0 && readers.length > 0 && (
        <div className="toolbar">
          <span className="m">{t('tools.readers', { count: readers.length })}</span>
          <Button type="button" className="btn small" onClick={() => { setText(''); setFilter('all'); setPicked(new Set(readers.map(key))); setWhole(true) }}>{t('tools.selectReaders')}</Button>
        </div>
      )}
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
            {rows.map((x) => (
              <Table.Row key={key(x)} selected={picked.has(key(x))}>
                <Table.Cell className="pick"><Check label={t('tools.select', { name: x.name })} checked={chosen.includes(x)} disabled={x.state === 'gone' || x.forbidden} onChange={(on) => { const next = new Set(picked); if (on) next.add(key(x)); else next.delete(key(x)); setPicked(next) }} /></Table.Cell>
                <Table.RowHead>
                  <Button type="button" className="link" onClick={() => setOpen(key(x))}>{x.name}</Button>
                  {x.dangerous && <span className="chip">{t('tools.dangerous')}</span>}
                  {x.read_only && <span className="chip">{t('tools.readOnly')}</span>}
                </Table.RowHead>
                {many && <Table.Cell className="m">{x.connection}</Table.Cell>}
                <Table.Cell><Status s={mark[x.verdict]} label={t(`tools.verdict.${x.state === 'gone' ? 'gone' : x.state === 'new' && x.verdict === 'ask' ? 'new' : x.verdict}`)} /></Table.Cell>
                <Table.Cell className="m does"><span>{x.description}</span></Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table.Table>
      )}
      {!whole && <Pager page={at} pages={pages} onChange={setPage} />}
      {detail && <Suspense fallback={null}><ToolDetail tool={detail} onClose={() => setOpen('')} onRule={(p, dangerous) => rule([detail], p, dangerous)} /></Suspense>}
    </Card>
  )
}
