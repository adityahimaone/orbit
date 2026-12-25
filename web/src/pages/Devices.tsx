import { send } from '../actions'
import type { PageProps } from '../App'
import { dateTime, gigabytes, pct, status, called, type Node } from '../format'
import { t } from '../i18n'
import { useLive } from '../live'
import Connection from '../parts/Connection'
import Measured from '../parts/Measured'
import Power from '../parts/Power'
import NoTerminal from '../parts/NoTerminal'
import Terminals from '../parts/Terminals'
import { daysUntilFull } from '../forecast'
import type { Devices as Data, History } from '../types'
import { Button } from '../ui/button'
import { Card, Empty, Load, PageHeader, Sources, Spark, Status } from '../ui/kit'
import { Picker } from '../ui/picker'
import * as Table from '../ui/table'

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
          const chart = (key: string, metric: string, limit?: number) => (
            <div className="metric">
              <p>{metric}</p>
              <Spark className="chart" points={history.data?.[`${key}:${node.name}`]} max={100} limit={limit} label={t('devices.history', { metric, name: node.name })} />
              {(history.data?.[`${key}:${node.name}`]?.length ?? 0) < 2 && <p className="m">{t(history.data?.[`${key}:${node.name}`] ? 'devices.firstHistory' : 'devices.noHistory')}</p>}
            </div>
          )
          return (
            <>
              <Sources sources={sources} now={now} />
              <div className="master">
                <Card title={t('devices.all')}>
                  {!nodes.length && <Empty>{t('devices.empty')}</Empty>}
                  <Table.Table label={t('devices.all')}>
                    <Table.Head columns={[t('devices.colName'), t('devices.colStatus'), { text: t('devices.colDisk'), num: true }, { text: t('devices.colMemory'), num: true }, { text: t('devices.colLoad'), num: true }]} />
                    <Table.Body>
                      {listed.map((n) => (
                        <Table.Row key={n.name} selected={n === node}>
                          <Table.RowHead><Button type="button" className="link" onClick={() => go(`/devices?n=${encodeURIComponent(n.name)}`)}>{n.name}</Button><span className="m"> {n.os}</span></Table.RowHead>
                          <Table.Cell><Status s={stale ? 'unknown' : status(n, disk_limit)} /></Table.Cell>
                          <Table.Cell className="num">{pct(n.disk_pct)}</Table.Cell>
                          <Table.Cell className="num">{pct(n.mem_pct)}</Table.Cell>
                          <Table.Cell className="num">{n.load_avg ?? '—'}</Table.Cell>
                        </Table.Row>
                      ))}
                    </Table.Body>
                  </Table.Table>
                </Card>
                {node && (
                  <Card title={node.name} note={node.self ? t('devices.agentHost') : node.os} actions={<Status s={stale ? 'unknown' : status(node, disk_limit)} />} className="detail">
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
                    {chart('disk', t('devices.disk'), disk_limit)}
                    {daysUntilFull(history.data?.[`disk:${node.name}`]) !== null && <p className="m pad">{t('net.full', { days: daysUntilFull(history.data?.[`disk:${node.name}`])! })}</p>}
                    {chart('mem', t('devices.memory'))}
                    {history.data?.[`cpu:${node.name}`] && chart('cpu', t('net.processor'))}
                  </Card>
                )}
              </div>
              {node && power.filter((p) => called(node, p.device)).map((p) => <Power key={`${p.machine}/${p.id}`} target={p} />)}
              {node && terminals.some((h) => called(node, h.device)) && <Terminals key={node.name} hosts={terminals.filter((h) => called(node, h.device))} />}
              {node && !/^(ios|android|tvos)$/i.test(node.os) && !terminals.some((h) => called(node, h.device)) && <NoTerminal name={node.name} />}
              {node && !node.self && <Connection key={node.name} name={node.name} />}
            </>
          )
        }}
      </Load>
    </>
  )
}
