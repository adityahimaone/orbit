import { send } from '../actions'
import type { PageProps } from '../App'
import { dateTime, gigabytes, pct, status, called, type Node } from '../format'
import { locale, t } from '../i18n'
import { useLive } from '../live'
import Clipboard from '../parts/Clipboard'
import Connection from '../parts/Connection'
import Measured from '../parts/Measured'
import Power from '../parts/Power'
import NoTerminal from '../parts/NoTerminal'
import Terminals from '../parts/Terminals'
import { daysUntilFull } from '../forecast'
import type { Devices as Data, History } from '../types'
import { Brand } from '../ui/brand'
import { Button } from '../ui/button'
import { Card, Empty, Load, PageHeader, Sources, Status } from '../ui/kit'
import { Picker } from '../ui/picker'
import * as Table from '../ui/table'
import { Legend, type Row, Rows, Sparkline } from '../ui/plot'
import { MultiSeriesChart, type MultiSeriesItem } from '../ui/viz'

// City names are proper nouns and read the same in both languages.
const CITIES: [string, number, number][] = [
  ['Jakarta', -6.2, 106.8], ['Singapore', 1.35, 103.8], ['Tokyo', 35.7, 139.7], ['Hong Kong', 22.3, 114.2], ['Mumbai', 19.1, 72.9],
  ['Sydney', -33.9, 151.2], ['Frankfurt', 50.1, 8.7], ['London', 51.5, -0.1], ['Amsterdam', 52.4, 4.9], ['New York', 40.7, -74],
  ['Washington DC', 39, -77], ['San Francisco', 37.8, -122.4], ['São Paulo', -23.5, -46.6],
]

function Place({ node }: { node: Node }) {
  const here = CITIES.find(([, lat, lon]) => node.lat !== null && Math.abs(lat - node.lat) < 0.5 && Math.abs(lon - node.lon!) < 0.5)
  const path = `/api/m/devices/places/${encodeURIComponent(node.name)}`
  return (
    <Picker
      label={t('devices.place')} value={here?.[0] ?? 'none'}
      onChange={(v) => {
        const city = CITIES.find((c) => c[0] === v)
        send(path, city ? 'PUT' : 'DELETE', city && { lat: city[1], lon: city[2] }, t('devices.placeSaved'))
      }}
      options={[['none', node.lat !== null && !here ? t('devices.placeCustom') : t('devices.placeHidden')], ...CITIES.map(([name]) => [name, name] as const)]}
    />
  )
}

export default function Devices({ go, url }: PageProps) {
  const q = useLive<Data>('/api/m/devices/list')
  const history = useLive<History>('/api/history')
  const wanted = new URLSearchParams(url.split('?')[1]).get('n')
  const now = Date.now()

  return (
    <>
      <PageHeader title={t('devices.title')} lead={t('devices.lead')} />
      <Load q={q} rows={6}>
        {({ nodes, sources, disk_limit, power = [], terminals = [] }) => {
          const stale = !!q.error || !sources.some((s) => s.state === 'live')
          const order = { off: 0, danger: 1, unknown: 2, ok: 3 }
          const listed = stale ? nodes : [...nodes].sort((a, b) => order[status(a, disk_limit)] - order[status(b, disk_limit)])
          const node = nodes.find((n) => n.name === wanted) ?? listed[0]

          const bars = (metric: 'disk_pct' | 'mem_pct', limit: number) => nodes
            .filter((n) => n[metric] !== null)
            .sort((a, b) => b[metric]! - a[metric]!)
            .map((n): Row => ({ id: n.name, name: n.name, value: n[metric]!, text: pct(n[metric]), mark: n[metric]! >= limit ? 'danger' : n[metric]! >= limit - 15 ? 'warn' : undefined, open: () => go(`/devices?n=${encodeURIComponent(n.name)}`) }))
          const usage = ([['disk_pct', 'widget.barsLabel', disk_limit], ['mem_pct', 'widget.memoryLabel', 90]] as const)
            .map(([metric, title, limit]) => ({ metric, title, rows: bars(metric, limit) }))
            .filter((u) => u.rows.length)

          const diskPts = node ? history.data?.[`disk:${node.name}`] ?? [] : []
          const memPts = node ? history.data?.[`mem:${node.name}`] ?? [] : []
          const cpuPts = node ? history.data?.[`cpu:${node.name}`] ?? [] : []
          const bucketMap = new Map<number, { date: Date; disk?: number; mem?: number; cpu?: number }>()
          const mergeSeries = (pts: [number, number][], field: 'disk' | 'mem' | 'cpu') => {
            for (const [at, val] of pts) {
              const key = Math.round(at / 60) * 60
              const row = bucketMap.get(key) ?? { date: new Date(key * 1000) }
              row[field] = val
              bucketMap.set(key, row)
            }
          }
          mergeSeries(diskPts, 'disk')
          mergeSeries(memPts, 'mem')
          mergeSeries(cpuPts, 'cpu')
          const detailData = [...bucketMap.entries()].sort((a, b) => a[0] - b[0]).map(([, row]) => row)
          const detailSeries: MultiSeriesItem[] = [
            ...(diskPts.length ? [{ key: 'disk', name: t('devices.disk'), kind: 'area' as const, color: 'var(--g1)' }] : []),
            ...(memPts.length ? [{ key: 'mem', name: t('devices.memory'), kind: 'line' as const, color: 'var(--g2)' }] : []),
            ...(cpuPts.length ? [{ key: 'cpu', name: t('net.processor'), kind: 'line' as const, color: 'var(--ch-muted)' }] : []),
          ]
          const hasAnyHistory = diskPts.length > 0 || memPts.length > 0 || cpuPts.length > 0
          const formatTick = (d: Record<string, unknown>) =>
            d.date instanceof Date ? d.date.toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''

          return (
            <>
              <Sources sources={sources} now={now} />
              {usage.length > 0 && (
                <Card title={t('net.viz.devicesOverview')}>
                  <div className="pageviz">
                    <div className="pageviz-grid">
                      {usage.map((u) => (
                        <div className="pageviz-pane" key={u.metric}>
                          <p className="m">{t(u.title)}</p>
                          <Rows rows={u.rows} max={100} label={t(u.title)} mode="flow" limit={8} />
                        </div>
                      ))}
                    </div>
                  </div>
                </Card>
              )}
              <div className="master">
                <Card title={t('devices.all')}>
                  {!nodes.length && <Empty>{t('devices.empty')}</Empty>}
                  <Table.Table label={t('devices.all')}>
                    <Table.Head columns={[t('devices.colName'), t('devices.colStatus'), { text: t('devices.colDisk'), num: true }, { text: t('devices.colMemory'), num: true }, { text: t('devices.colLoad'), num: true }, t('net.viz.trend')]} />
                    <Table.Body>
                      {listed.map((n) => {
                        const rowPts = (history.data?.[`disk:${n.name}`] ?? history.data?.[`mem:${n.name}`] ?? [])
                        const rowStatus = stale ? 'unknown' : status(n, disk_limit)
                        const sparkColor = rowStatus === 'danger' ? 'var(--dng)' : rowStatus === 'off' ? 'var(--ch-muted)' : 'var(--g1)'
                        return (
                          <Table.Row key={n.name} selected={n === node}>
                            <Table.RowHead><Button type="button" className="link" onClick={() => go(`/devices?n=${encodeURIComponent(n.name)}`)}>{n.name}</Button><span className="m"> <Brand name={n.os} mark />{n.os}</span></Table.RowHead>
                            <Table.Cell><Status s={rowStatus} /></Table.Cell>
                            <Table.Cell className="num">{pct(n.disk_pct)}</Table.Cell>
                            <Table.Cell className="num">{pct(n.mem_pct)}</Table.Cell>
                            <Table.Cell className="num">{n.load_avg ?? '—'}</Table.Cell>
                            <Table.Cell>
                              {rowPts.length >= 2 ? (
                                <div className="rowspark">
                                  <Sparkline values={rowPts.map(([, v]) => v)} color={sparkColor} label={t('devices.history', { metric: t('devices.disk'), name: n.name })} />
                                </div>
                              ) : (
                                <span className="m">—</span>
                              )}
                            </Table.Cell>
                          </Table.Row>
                        )
                      })}
                    </Table.Body>
                  </Table.Table>
                </Card>
                {node && (
                  <Card title={node.name} note={<><Brand name={node.os} mark />{node.self ? t('devices.agentHost') : node.os}</>} actions={<Status s={stale ? 'unknown' : status(node, disk_limit)} />} className="detail">
                    {terminals.some((h) => called(node, h.device)) ? <Terminals key={node.name} hosts={terminals.filter((h) => called(node, h.device))} />
                      : !/^(ios|android|tvos)$/i.test(node.os) && <NoTerminal key={node.name} name={node.name} />}
                    <dl>
                      <dt>{t('devices.lastSeen')}</dt><dd>{node.online ? t('devices.onlineNow') : node.last_seen && !node.last_seen.startsWith('0001') ? dateTime(node.last_seen) : '—'}</dd>
                      <dt>{t('devices.keyExpiry')}</dt><dd>{node.key_expiry ? dateTime(node.key_expiry) : '—'}</dd>
                      <dt>{t('devices.load')}</dt><dd>{node.load_avg ?? '—'}</dd>
                    </dl>
                    <Measured node={node} now={now} />
                    {node.exit && <dl><dt>{t('net.exit')}</dt><dd>{t('net.exitOffered')}</dd></dl>}
                    {node.spec && (
                      <dl aria-label={t('net.specs')}>
                        {node.spec.cpu && <><dt>{t('net.cpu')}</dt><dd>{node.spec.cpu}{node.spec.cores ? ` · ${t('net.cores', { cores: node.spec.cores })}` : ''}</dd></>}
                        {node.spec.gpu && <><dt>{t('net.gpu')}</dt><dd>{node.spec.gpu}</dd></>}
                        {!!node.spec.mem_total && <><dt>{t('net.memory')}</dt><dd>{gigabytes(node.spec.mem_total)}</dd></>}
                        {!!node.spec.disk_total && <><dt>{t('net.disk')}</dt><dd>{gigabytes(node.spec.disk_total)}</dd></>}
                        {node.spec.os && <><dt>{t('net.system')}</dt><dd>{node.spec.os}</dd></>}
                        {node.relay && <><dt>{t('net.relay')}</dt><dd>{node.relay}</dd></>}
                      </dl>
                    )}
                    <div className="pad"><Place key={node.name} node={node} /></div>
                    <div className="metric">
                      {detailData.length >= 2 && detailSeries.length > 0 ? (
                        <>
                        <MultiSeriesChart
                          data={detailData}
                          series={detailSeries}
                          threshold={{ y1: disk_limit, y2: 100 }}
                          formatValue={(v) => `${Math.round(v)}%`}
                          formatX={formatTick}
                          height={210}
                          label={t('net.viz.deviceMetrics', { name: node.name })}
                        />
                          <Legend parts={detailSeries.map((s) => ({ id: s.key, name: s.name, value: 0, color: s.color! }))} values={false} />
                        </>
                      ) : (
                        <p className="m">{t(hasAnyHistory ? 'devices.firstHistory' : 'devices.noHistory')}</p>
                      )}
                      {daysUntilFull(diskPts) !== null && <p className="m">{t('net.full', { days: daysUntilFull(diskPts)! })}</p>}
                    </div>
                  </Card>
                )}
              </div>
              {node && power.filter((p) => called(node, p.device)).map((p) => <Power key={`${p.machine}/${p.id}`} target={p} />)}
              {node && !node.self && <Connection key={node.name} name={node.name} />}
              <Clipboard />
            </>
          )
        }}
      </Load>
    </>
  )
}
