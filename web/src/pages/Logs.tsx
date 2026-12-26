import { useCallback, useEffect, useState } from 'react'
import { toast } from '../actions'
import type { PageProps } from '../App'
import { api, request } from '../api'
import { buckets } from '../plot'
import { actionName, attentionTitle, dateTime, moduleName, number, type Mark } from '../format'
import { locale, netWords, t, type Key } from '../i18n'
import { locate } from '../nav'
import { apiQuery, exportFile, FILTERS, pageUrl, parseFilters, withFilter, type Filter } from '../logQuery'
import type { Audit, Facets, LogEntry, LogPage } from '../types'
import { Button } from '../ui/button'
import { DateField } from '../ui/date'
import { SearchBox } from '../ui/form'
import { Icon } from '../ui/icons'
import { Card, Empty, ErrorState, PageHeader, Segmented, Skeleton, Status } from '../ui/kit'
import { Pager } from '../ui/pager'
import { Picker } from '../ui/picker'
import { SidePanel } from '../ui/sheet'
import * as Table from '../ui/table'
import { Columns, Legend, type RowPart, useSize } from '../ui/plot'

const KINDS = ['audit', 'sync', 'attention', 'alert', 'dns'] as const
const LEVELS = ['info', 'warn', 'error'] as const
const ACTORS = ['user', 'agent', 'cron', 'system'] as const
const STATUSES = ['ok', 'error', 'open', 'resolved', 'snoozed'] as const
const mark: Record<LogEntry['level'], Mark> = { info: 'ok', warn: 'warn', error: 'danger' }

/** What happened to what, in words. */
function detail(e: LogEntry) {
  if (e.log === 'attention') return attentionTitle(e.target, e.params)
  const error = e.params.error ? String(e.params.error) : ''
  return [e.target || e.source, error].filter(Boolean).join(' · ') || '—'
}

const levelParts = (entries: LogEntry[]): RowPart[] => ([['info', 'var(--g1)', undefined], ['warn', 'var(--wrn)', 'warn'], ['error', 'var(--dng)', 'danger']] as const)
  .map(([id, color, look]) => ({ id, name: t(`logs.levels.${id}`), value: entries.filter((e) => e.level === id).length, color, mark: look }))

/** When the entries on this page happened, by level. */
function When({ entries }: { entries: LogEntry[] }) {
  const [ref, { w }] = useSize<HTMLDivElement>()
  const at = entries.map((e) => e.at)
  const oneDay = Math.max(...at) - Math.min(...at) < 86_400
  const name = (s: number) => new Date(s * 1000).toLocaleString(locale(), oneDay ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short' })
  const full = (s: number) => new Date(s * 1000).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  const columns = buckets(at, Math.max(6, Math.min(30, Math.floor(w / 36)))).map((b) => ({ id: `${b.start}`, label: name(b.start), title: `${full(b.start)} – ${full(b.end)}`, parts: levelParts(b.items.map((i) => entries[i])) }))
  return (
    <div className="pageviz">
      <div ref={ref}>{w > 0 && <Columns columns={columns} height={132} label={t('net.viz.logsHist', { count: entries.length })} />}</div>
      <Legend parts={levelParts(entries)} />
    </div>
  )
}

export default function Logs({ go, url }: PageProps) {
  const filters = parseFilters(url)
  const query = apiQuery(filters).toString()
  const [result, setResult] = useState<{ data: LogPage | null; error: string; query: string }>({ data: null, error: '', query: '' })
  const [facets, setFacets] = useState<Facets>({ actions: [], sources: [], modules: [] })
  const [intact, setIntact] = useState<boolean | null>(null)
  const [open, setOpen] = useState<LogEntry | null>(null)
  const [text, setText] = useState(filters.q ?? '')
  const [turn, setTurn] = useState(0)
  // Phones start with the filters folded away so the entries are on screen.
  const [showFilters, setShowFilters] = useState(false)
  const [, setWords] = useState(0)
  useEffect(() => { void netWords().then(() => setWords((n) => n + 1)) }, [])

  const set = useCallback((key: Filter | 'page', value: string) => go(pageUrl(withFilter(parseFilters(location.search), key, value))), [go])

  // The log does not poll: it loads when the filters change or on Refresh, to keep D1 reads low.
  useEffect(() => {
    let current = true
    api<LogPage>(`/api/log?${query}`).then(
      (data) => current && setResult({ data, error: '', query }),
      (e) => current && setResult((r) => ({ ...r, error: e.message, query })),
    )
    return () => { current = false }
  }, [query, turn])

  useEffect(() => {
    api<Facets>('/api/log/facets').then(setFacets, () => {})
    api<Audit>('/api/audit').then((a) => setIntact(a.intact), () => {})
  }, [turn])

  // Typing waits a moment before it becomes a filter; back and forward refill the box.
  useEffect(() => { setText(filters.q ?? '') }, [filters.q])
  useEffect(() => {
    if (text === (parseFilters(location.search).q ?? '')) return
    const timer = setTimeout(() => set('q', text.trim()), 300)
    return () => clearTimeout(timer)
  }, [text, set])

  const download = async (format: 'json' | 'csv') => {
    try {
      const blob = new Blob([await exportFile(filters, format, request)], { type: format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json' })
      const href = URL.createObjectURL(blob)
      Object.assign(document.createElement('a'), { href, download: `orbit-log.${format}` }).click()
      URL.revokeObjectURL(href)
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  const pick = (key: Filter, label: Key, options: readonly (readonly [string, string])[]) => (
    <Picker label={t(label)} value={filters[key] ?? 'any'} onChange={(v) => set(key, v === 'any' ? '' : v)} options={[['any', t('logs.any')], ...options]} />
  )
  // Rows of another filter never stand under this one while it loads.
  const data = result.query === query ? result.data : null
  const error = result.query === query ? result.error : ''
  const filtered = FILTERS.some((k) => k !== 'order' && filters[k])

  return (
    <>
      <PageHeader title={filters.log ? t(locate(url).child!.label) : t('logs.title')} lead={t('logs.lead')}>
        {intact !== null && <span className="chip"><Status s={intact ? 'ok' : 'danger'} label={intact ? t('logs.intact') : t('logs.broken')} /></span>}
        <Button type="button" className="btn" onClick={() => setTurn(turn + 1)}><Icon name="sync" size={15} />{t('logs.refresh')}</Button>
      </PageHeader>

      <Card title={t('logs.filters')} className={`filtercard${showFilters ? ' open' : ''}`} actions={
        <div className="row">
          {filtered && <Button type="button" className="btn small" onClick={() => { setText(''); go('/logs') }}>{t('logs.clear')}</Button>}
          <Button type="button" className="btn small filtertoggle" aria-expanded={showFilters} onClick={() => setShowFilters(!showFilters)}>
            {showFilters ? t('common.hide') : t('common.show')}{filtered && ` (${FILTERS.filter((k) => k !== 'order' && filters[k]).length})`}
          </Button>
        </div>
      }>
        <div className="levelrow">
          <Segmented label={t('logs.level')} value={filters.level ?? 'any'} onChange={(v) => set('level', v === 'any' ? '' : v)} options={[['any', t('logs.any')] as const, ...LEVELS.map((l) => [l, t(`logs.levels.${l}`)] as const)]} />
        </div>
        <div className="filters" role="search">
          <div className="field wide"><span aria-hidden="true">{t('logs.search')}</span><SearchBox label={t('logs.search')} placeholder={t('logs.searchPlaceholder')} value={text} onChange={setText} /></div>
          <DateField label={t('logs.from')} value={filters.from ?? ''} onChange={(v) => set('from', v)} />
          <DateField label={t('logs.to')} value={filters.to ?? ''} onChange={(v) => set('to', v)} />
          {pick('log', 'logs.log', KINDS.map((k) => [k, t(`logs.kinds.${k}`)]))}
          {pick('module', 'logs.module', facets.modules.map((m) => [m, moduleName(m)]))}
          {pick('source', 'logs.source', facets.sources.map((s) => [s, s]))}
          {pick('actor', 'logs.actor', ACTORS.map((a) => [a, t(`logs.actors.${a}`)]))}
          {pick('action', 'logs.action', facets.actions.map((a) => [a, actionName(a)]))}
          {pick('status', 'logs.status', STATUSES.map((s) => [s, t(`logs.statuses.${s}`)]))}
        </div>
      </Card>

      <Card
        title={data ? t('logs.count', { count: data.total }) : t('logs.title')}
        note={t('logs.exportNote')}
        actions={
          <div className="row">
            <Button type="button" className="btn small" onClick={() => set('order', filters.order === 'asc' ? '' : 'asc')}><Icon name="sort" size={15} />{filters.order === 'asc' ? t('logs.oldest') : t('logs.newest')}</Button>
            <Button type="button" className="btn small" disabled={!data?.total} onClick={() => download('json')}>{t('logs.exportJson')}</Button>
            <Button type="button" className="btn small" disabled={!data?.total} onClick={() => download('csv')}>{t('logs.exportCsv')}</Button>
          </div>
        }
      >
        {error && <ErrorState message={error} stale={!!data} />}
        {!data ? (!error && <Skeleton rows={8} />) : (
          <div>
            {!data.entries.length && <Empty>{filtered ? t('logs.empty') : t('logs.emptyAll')}</Empty>}
            {data.entries.length > 1 && <When entries={data.entries} />}
            {!!data.entries.length && (
              <Table.Table label={t('logs.title')}>
                <Table.Head columns={[t('logs.time'), t('logs.level'), t('logs.action'), t('logs.module'), t('logs.actor'), t('logs.status'), t('logs.target'), { text: t('logs.open'), hidden: true }]} />
                <Table.Body>
                  {data.entries.map((e) => (
                    <Table.Row key={e.id}>
                      <Table.Cell>{dateTime(e.at)}</Table.Cell>
                      <Table.Cell><Status s={mark[e.level]} label={t(`logs.levels.${e.level}`)} /></Table.Cell>
                      <Table.RowHead>{actionName(e.action)}</Table.RowHead>
                      <Table.Cell className="m">{e.module ? moduleName(e.module) : '—'}</Table.Cell>
                      <Table.Cell className="m">{t(`logs.actors.${e.actor}` as Key)}</Table.Cell>
                      <Table.Cell className="m">{t(`logs.statuses.${e.status}` as Key)}</Table.Cell>
                      <Table.Cell className="m clip">{detail(e)}</Table.Cell>
                      <Table.Cell><Button type="button" className="icon" aria-label={`${t('logs.open')}: ${actionName(e.action)}, ${dateTime(e.at)}`} onClick={() => setOpen(e)}><Icon name="right" size={16} /></Button></Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table.Table>
            )}
            <Pager page={data.page} pages={Math.ceil(data.total / data.size)} onChange={(p) => set('page', String(p))} />
          </div>
        )}
      </Card>

      {open && (
        <SidePanel title={t('logs.details')} onClose={() => setOpen(null)}>
          <dl>
            <dt>{t('logs.time')}</dt><dd>{dateTime(open.at)}</dd>
            <dt>{t('logs.action')}</dt><dd>{actionName(open.action)} <code>{open.action}</code></dd>
            <dt>{t('logs.log')}</dt><dd>{t(`logs.kinds.${open.log}`)}</dd>
            <dt>{t('logs.module')}</dt><dd>{open.module ? moduleName(open.module) : '—'}</dd>
            <dt>{t('logs.source')}</dt><dd>{open.source || '—'}</dd>
            <dt>{t('logs.level')}</dt><dd>{t(`logs.levels.${open.level}`)}</dd>
            <dt>{t('logs.actor')}</dt><dd>{t(`logs.actors.${open.actor}` as Key)}</dd>
            <dt>{t('logs.status')}</dt><dd>{t(`logs.statuses.${open.status}` as Key)}</dd>
            <dt>{t('logs.target')}</dt><dd>{detail(open)}</dd>
            {!!Object.keys(open.params).length && <><dt>{t('logs.params')}</dt><dd><code>{JSON.stringify(open.params)}</code></dd></>}
            {open.log === 'audit' && (
              <>
                <dt>{t('logs.seq')}</dt><dd>{number(Number(open.id.slice(2)))}</dd>
                <dt>{t('logs.via')}</dt><dd>{open.via}</dd>
                <dt>{t('logs.hash')}</dt><dd><code>{open.hash}</code></dd>
                <dt>{t('logs.prevHash')}</dt><dd><code>{open.prev_hash || '—'}</code></dd>
              </>
            )}
          </dl>
        </SidePanel>
      )}
    </>
  )
}
