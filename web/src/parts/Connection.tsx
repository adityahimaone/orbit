// The heartbeat of one device: ping from the VPS, with a mark for every ping that got no answer.
import { useEffect, useState } from 'react'
import { api } from '../api'
import { dateTime, ms, number } from '../format'
import { locale, t } from '../i18n'
import { Card, Empty, ErrorState, Segmented, Skeleton } from '../ui/kit'

/** [time, median, 95th percentile, lost, sent]; -1 means nothing answered. */
type Point = [number, number, number, number, number]
type Net = { range: string; via: string; points: Point[]; now: number }

const RANGES = [['1h', 'net.ranges.h1'], ['6h', 'net.ranges.h6'], ['48h', 'net.ranges.h48'], ['90d', 'net.ranges.d90']] as const
type Range = (typeof RANGES)[number][0]
const SPAN: Record<Range, number> = { '1h': 3600, '6h': 21600, '48h': 172800, '90d': 7776000 }

function useNet(name: string, range: Range) {
  const [state, set] = useState<{ key: string; data?: Net; error?: string }>({ key: '' })
  const key = `${name} ${range}`
  const [tries, retry] = useState(0)
  useEffect(() => {
    let on = true
    const load = () => {
      if (document.hidden) return
      api<Net>(`/api/m/devices/net/${encodeURIComponent(name)}?range=${range}`).then(
        (data) => on && set({ key, data }),
        (e) => on && set((s) => ({ key, data: s.key === key ? s.data : undefined, error: e.message })),
      )
    }
    load()
    // The last hour also asks the agent to send more often, for as long as this is open.
    const timer = window.setInterval(load, range === '1h' ? 15_000 : 120_000)
    return () => { on = false; clearInterval(timer) }
  }, [name, range, key, tries])
  return { ...(state.key === key ? state : {}), retry: () => retry((n) => n + 1) }
}

function Trace({ net, range, label }: { net: Net; range: Range; label: string }) {
  const [at, setAt] = useState<Point | null>(null)
  const span = SPAN[range], from = net.now - span
  const top = Math.max(20, ...net.points.map((p) => p[2])) * 1.15
  const x = (time: number) => (Math.max(0, (time - from) / span) * 1000).toFixed(1)
  const y = (v: number) => (96 - (v / top) * 92).toFixed(1)
  // A gap longer than three steps, or a ping without answer, breaks the line.
  const gap = Math.max(20, span / 120) * 3
  const path = (i: 1 | 2) => net.points.map((p, n) => {
    if (p[i] < 0) return ''
    const prev = net.points[n - 1]
    return `${!prev || prev[i] < 0 || p[0] - prev[0] > gap ? 'M' : 'L'}${x(p[0])} ${y(p[i])}`
  }).join('')
  const nearest = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const time = from + ((e.clientX - box.left) / box.width) * span
    setAt(net.points.reduce<Point | null>((best, p) => (!best || Math.abs(p[0] - time) < Math.abs(best[0] - time) ? p : best), null))
  }
  return (
    <>
      <svg className="ekg" viewBox="0 0 1000 100" preserveAspectRatio="none" role="img" aria-label={label} onPointerMove={nearest} onPointerDown={nearest} onPointerLeave={() => setAt(null)}>
        {(range === '1h' || range === '6h') ? null : <path d={path(2)} className="p95" />}
        <path d={path(1)} className="line" />
        {net.points.filter((p) => p[3]).map((p) => <path key={p[0]} d={`M${x(p[0])} 100v-${Math.max(8, (p[3] / p[4]) * 40).toFixed(0)}`} className="lost" />)}
        {at && <path d={`M${x(at[0])} 0v100`} className="cursor" />}
      </svg>
      <p className="m pad ekgread">{at
        ? `${new Date(at[0] * 1000).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'medium' })} · ${at[1] < 0 ? t('net.noAnswer') : ms(at[1])}`
        : `0 – ${ms(top)} · ${dateTime(from)}`}</p>
    </>
  )
}

export default function Connection({ name }: { name: string }) {
  const [range, setRange] = useState<Range>('1h')
  const { data, error, retry } = useNet(name, range)
  const heard = data?.points.filter((p) => p[1] >= 0) ?? []
  const last = data?.points[data.points.length - 1]
  const sent = data?.points.reduce((n, p) => n + p[4], 0) ?? 0
  const lost = data?.points.reduce((n, p) => n + p[3], 0) ?? 0
  const middle = (i: 1 | 2) => (heard.length ? heard.map((p) => p[i]).sort((a, b) => a - b)[Math.floor(heard.length / 2)] : null)
  // Only a ping of the last half minute is called live.
  const live = range === '1h' && !error && !!last && data!.now - last[0] < 90
  return (
    <Card title={t('net.title')} note={t('net.note')} actions={<Segmented label={t('net.range')} value={range} onChange={setRange} options={RANGES.map(([v, key]) => [v, t(key)] as const)} />}>
      {error && <ErrorState message={error} stale={!!data} retry={retry} />}
      {!data && !error && <Skeleton />}
      {data && !data.points.length && <Empty>{t('net.quiet')}</Empty>}
      {data && !!data.points.length && (
        <>
          <dl>
            <dt>{t('net.now')}</dt><dd>{last![1] < 0 ? t('net.noAnswer') : ms(last![1])}</dd>
            <dt>{t('net.median')}</dt><dd>{ms(middle(1))}</dd>
            <dt>{t('net.p95')}</dt><dd>{ms(middle(2))}</dd>
            <dt>{t('net.loss')}</dt><dd>{`${number(Math.round((lost / Math.max(sent, 1)) * 1000) / 10)}%`}</dd>
            <dt>{t('net.via')}</dt><dd>{data.via ? t(`net.path.${data.via as 'direct' | 'derp' | 'peer'}`) : '—'}</dd>
          </dl>
          <Trace net={data} range={range} label={t('net.chart', { name, range: t(RANGES.find((r) => r[0] === range)![1]) })} />
          <p className="m pad">{live ? t('net.live') : `${t('net.delayed')} · ${dateTime(last![0])}`}</p>
        </>
      )}
    </Card>
  )
}
