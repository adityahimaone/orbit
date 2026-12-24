import { useState } from 'react'
import { send } from '../actions'
import { age, visible } from '../format'
import { t, tx } from '../i18n'
import { useLive } from '../live'
import type { SavedView, Tools } from '../types'
import { Button } from '../ui/button'
import { Icon } from '../ui/icons'
import { Card, Empty, Load, Status } from '../ui/kit'
import { Scroll } from '../ui/scroll'
import * as Table from '../ui/table'
import { cell, shape } from '../view'
import ViewForm from './ViewForm'

type Full = { args: Record<string, unknown>; result: { text: string; cut: boolean } | null }

function Result({ result: { text, cut }, label }: { result: NonNullable<Full['result']>; label: string }) {
  const v = shape(text)
  return (
    <>
      {'text' in v ? <Scroll label={label} axis="vertical" className="viewtext"><pre className="definition">{visible(v.text) || t('views.nothing')}</pre></Scroll> : (
        <Table.Table label={label}>
          <Table.Head columns={v.columns} />
          <Table.Body>{v.rows.map((r, i) => <Table.Row key={i}>{v.columns.map((c) => <Table.Cell key={c}>{visible(cell(r[c]))}</Table.Cell>)}</Table.Row>)}</Table.Body>
        </Table.Table>
      )}
      {'rows' in v && v.total > v.rows.length && <p className="m pad">{t('views.firstRows', { count: v.rows.length, total: v.total })}</p>}
      {cut && <p className="m pad">{t('views.cut')}</p>}
    </>
  )
}

function One({ view: v, server }: { view: SavedView; server: string }) {
  const q = useLive<Full>(`/api/m/tools/views/${v.id}`)
  const [editing, setEditing] = useState(false)
  const now = Date.now()
  const status = v.error ? <Status s="danger" label={tx(`tools.error.${v.error}`, v.error)} /> : v.stale ? <Status s="warn" label={t('source.stale')} /> : null
  return (
    <Card title={v.name} note={`${server} · ${v.tool} · ${t(`views.times.t${v.every as 0 | 900 | 3600 | 21600 | 86400}`)}`} actions={(
      <div className="row">
        <Button type="button" className="btn small" aria-label={`${t('views.run')}: ${v.name}`} onClick={() => send(`/api/m/tools/views/${v.id}/run`, 'POST', undefined, t('views.ran'))}><Icon name="sync" size={15} />{t('views.run')}</Button>
        <Button type="button" className="btn small" aria-label={`${t('common.edit')}: ${v.name}`} disabled={!q.data} onClick={() => setEditing(true)}>{t('common.edit')}</Button>
      </div>
    )}>
      <div className="toolbar"><span className="m">{v.ok_at ? t('views.from', { age: age(v.ok_at, now) }) : t('views.never')}</span>{status && <span className="m">{status}</span>}</div>
      <Load q={q} rows={3}>{(d) => (d.result ? <Result result={d.result} label={v.name} /> : <Empty>{t('views.noResult')}</Empty>)}</Load>
      {editing && q.data && <ViewForm id={v.id} connection={v.connection} tool={v.tool} start={{ name: v.name, args: JSON.stringify(q.data.args, null, 2), every: v.every }} onClose={() => setEditing(false)} />}
    </Card>
  )
}

/** Tools that only read, with their input and last result. */
export default function Views({ data, onTools }: { data: Tools; onTools: () => void }) {
  const q = useLive<{ views: SavedView[]; max: number }>('/api/m/tools/views')
  const server = new Map(data.connections.map((c) => [c.id, c.name]))
  return (
    <Load q={q} rows={6}>
      {(d) => (!d.views.length
        ? <Card quiet title={t('views.title')} note={t('views.note')} actions={<Button type="button" className="btn small" onClick={onTools}>{t('mcp.tabs.tools')}</Button>}><Empty>{t('views.empty')}</Empty></Card>
        : <>{d.views.map((v) => <One key={v.id} view={v} server={server.get(v.connection) ?? v.connection} />)}</>)}
    </Load>
  )
}
