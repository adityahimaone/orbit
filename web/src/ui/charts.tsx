// Lines, areas and scatter, drawn by @bklit/ui. Bars, treemap, flow, heatmap and dial are Orbit's own, in plot.tsx.
// Kept as the single charts-*.js chunk (<= 130 KB gzip per scripts/budget.mjs).
import '@bklit/ui/styles.css'
import {
  Area,
  AreaChart,
  ChartTooltip,
  ComposedChart,
  Grid,
  ProjectionLine,
  ReferenceArea,
  Scatter,
  ScatterChart,
  SeriesBar,
  XAxis,
  YAxis,
} from '@bklit/ui'
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
/** Shades of the group colour of the card around the chart. */
const PALETTE = ['var(--g1)', 'var(--g2)', 'var(--g3)', 'var(--g4)'] as const

function useReduced(): boolean {
  const [reduced, setReduced] = useState(() =>
    typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)').matches : false,
  )
  useEffect(() => {
    if (typeof matchMedia !== 'function') return
    const mq = matchMedia('(prefers-reduced-motion: reduce)')
    const on = () => setReduced(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return reduced
}

/** How many dates fit under a chart without touching. The ref follows the element, also when an empty chart gets its data. */
function useTicks(labels: string[], left = 52): [(el: HTMLDivElement | null) => (() => void) | undefined, number] {
  const [w, setW] = useState(0)
  const ref = useCallback((el: HTMLDivElement | null) => {
    if (!el) return undefined
    const watch = new ResizeObserver(() => setW(el.clientWidth))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  const label = Math.max(0, ...labels.map((l) => l.length)) * 7 + 24
  return [ref, Math.max(2, Math.min(6, Math.floor((w - left - 30) / label)))]
}

/** Room for the longest number on the axis: '5,000,000' must not lose its first digits. */
function axisRoom(rows: Record<string, unknown>[], keys: string[], format: (v: number) => string, stacked = false): number {
  let top = 0
  for (const row of rows) {
    const values = keys.map((k) => row[k]).filter((v): v is number => typeof v === 'number')
    top = Math.max(top, stacked ? values.reduce((n, v) => n + v, 0) : Math.max(0, ...values))
  }
  // Ticks are round numbers a little above the top, so their text can be longer than the values.
  const longest = Math.max(...[1.2, 1, 0.75, 0.5, 0.25].map((n) => format(10 ** Math.floor(Math.log10(top || 1)) * Math.ceil((top * n) / 10 ** Math.floor(Math.log10(top || 1)))).length))
  return Math.min(110, Math.max(52, longest * 7 + 14))
}

/** The rows plus empty ones for the days of the projection, so the axis names those days in Orbit's own format. */
function withDays(data: Record<string, unknown>[], xKey: string, projection?: { data: { date: Date }[] }): Record<string, unknown>[] {
  if (!projection || projection.data.length < 2) return data
  return [...data, ...projection.data.slice(1).map((p) => ({ [xKey]: p.date }))]
}

export type Point = { at: number; value: number | null }

export type TimeChartProps = {
  points: Point[]
  name: string
  label: string
  format: (v: number) => string
  tick: (at: number) => string
  color?: string
  height?: number | string
  className?: string
}

/** Values over time. A null value stays a gap; the line never crosses missing data. */
export default function TimeChart({
  points,
  name,
  label,
  format,
  tick,
  color = 'var(--g1)',
  height,
  className,
}: TimeChartProps) {
  const reduced = useReduced()
  const data = useMemo(() => points.map((p) => ({ date: new Date(p.at * 1000), value: p.value })), [points])
  const labels = useMemo(() => points.map((p) => tick(p.at)), [points, tick])
  const left = useMemo(() => axisRoom(data, ['value'], format), [data, format])
  const [box, ticks] = useTicks(labels, left)
  const boxStyle: CSSProperties | undefined = height != null ? { height } : undefined

  if (!data.length) {
    return <div ref={box} className={className ? `bigchart ${className}` : 'bigchart'} style={boxStyle} role="img" aria-label={label} />
  }

  return (
    <div ref={box} className={className ? `bigchart ${className}` : 'bigchart'} style={boxStyle} role="img" aria-label={label}>
      <AreaChart
        data={data}
        margin={{ top: 12, right: 30, bottom: 34, left }}
        aspectRatio="auto"
        style={{ height: '100%' }}
        animationDuration={reduced ? 0 : 420}
        yDomainTween={false}
      >
        <Grid horizontal numTicksRows={4} />
        <Area
          dataKey="value"
          fill={color}
          stroke={color}
          fillOpacity={0.28}
          gradientToOpacity={0.02}
          strokeWidth={2}
          connectNulls={false}
        />
        <XAxis labels={labels} numTicks={ticks} />
        <YAxis numTicks={4} formatValue={format} />
        <ChartTooltip
          dateLabels={labels}
          datePillAnimation="static"
          content={({ point }) => (
            <div className="charttip">
              <div className="charttip-row">
                <span className="charttip-key">
                  <i className="charttip-dot" style={{ background: color }} />
                  {name}
                </span>
                <strong>{typeof point.value === 'number' ? format(point.value) : '—'}</strong>
              </div>
            </div>
          )}
        />
      </AreaChart>
    </div>
  )
}

export type AreaSeriesItem = {
  key: string
  name: string
  color?: string
  fillOpacity?: number
}

export type ThresholdAreaChartProps = {
  data: Record<string, unknown>[]
  xKey?: string
  series: AreaSeriesItem[]
  label: string
  formatValue?: (v: number) => string
  formatX?: (d: Record<string, unknown>, index: number) => string
  stacked?: boolean
  threshold?: { y1: number; y2?: number; fill?: string; stroke?: string }
  projection?: {
    data: { date: Date; value: number }[]
    stroke?: string
    target?: number
    showEndLabel?: boolean
    formatEndLabel?: (v: number) => string
  }
  compact?: boolean
  height?: number | string
  className?: string
}

/** Area chart with optional stacking, warning threshold zone, and projection line. */
export function ThresholdAreaChart({
  data: rows,
  xKey = 'date',
  series,
  label,
  formatValue = (v) => String(Math.round(v)),
  formatX,
  stacked = false,
  threshold,
  projection,
  compact = false,
  height = '100%',
  className,
}: ThresholdAreaChartProps) {
  const reduced = useReduced()
  const data = useMemo(() => withDays(rows, xKey, projection), [rows, xKey, projection])
  const labels = useMemo(
    () =>
      data.map((row, i) => {
        if (formatX) return formatX(row, i)
        const v = row[xKey]
        return v instanceof Date ? v.toLocaleDateString() : String(v ?? '')
      }),
    [data, xKey, formatX],
  )
  const left = useMemo(() => axisRoom(data, series.map((s) => s.key), formatValue, stacked), [data, series, formatValue, stacked])
  const [box, ticks] = useTicks(labels, left)

  if (!data.length || !series.length) {
    return <div ref={box} className={className ? `viz-box ${className}` : 'viz-box'} style={{ height }} role="img" aria-label={label} />
  }

  const margin = compact ? { top: 6, right: 6, bottom: 6, left: 6 } : { top: 12, right: 30, bottom: 32, left }

  return (
    <div ref={box} className={className ? `viz-box ${className}` : 'viz-box'} style={{ height }} role="img" aria-label={label}>
      <AreaChart
        data={data}
        xDataKey={xKey}
        stacked={stacked}
        margin={margin}
        aspectRatio="auto"
        style={{ height: '100%' }}
        animationDuration={reduced ? 0 : 420}
        yDomainTween={false}
      >
        {!compact && <Grid horizontal numTicksRows={4} />}
        {threshold && (
          <ReferenceArea
            y1={threshold.y1}
            y2={threshold.y2}
            fill={threshold.fill ?? 'var(--dng)'}
            fillOpacity={0.14}
            stroke={threshold.stroke ?? 'var(--dng)'}
            strokeStyle="dashed"
          />
        )}
        {series.map((s, i) => {
          const color = s.color ?? PALETTE[i % PALETTE.length]
          return (
            <Area
              key={s.key}
              dataKey={s.key}
              fill={color}
              stroke={color}
              fillOpacity={s.fillOpacity ?? (stacked ? 0.36 : 0.24)}
              gradientToOpacity={stacked ? 0.14 : 0.02}
              strokeWidth={compact ? 1.75 : 2}
              connectNulls={false}
            />
          )
        })}
        {projection && projection.data.length >= 2 && (
          <ProjectionLine
            data={projection.data}
            stroke={projection.stroke ?? 'var(--g2)'}
            strokeDasharray="5,4"
            target={projection.target}
            showEndLabel={projection.showEndLabel}
            formatEndLabel={projection.formatEndLabel}
          />
        )}
        {!compact && <XAxis labels={labels} numTicks={ticks} />}
        {!compact && <YAxis numTicks={4} formatValue={formatValue} />}
        <ChartTooltip
          dateLabels={labels}
          datePillAnimation="static"
          content={({ point }) => (
            <div className="charttip">
              {series.map((s, i) => {
                const raw = point[s.key]
                const color = s.color ?? PALETTE[i % PALETTE.length]
                return (
                  <div key={s.key} className="charttip-row">
                    <span className="charttip-key">
                      <i className="charttip-dot" style={{ background: color }} />
                      {s.name}
                    </span>
                    <strong>{typeof raw === 'number' ? formatValue(raw) : '—'}</strong>
                  </div>
                )
              })}
            </div>
          )}
        />
      </AreaChart>
    </div>
  )
}

export type MultiSeriesItem = {
  key: string
  name: string
  kind: 'area' | 'line' | 'bar'
  color?: string
  fillOpacity?: number
}

export type MultiSeriesChartProps = {
  data: Record<string, unknown>[]
  xKey?: string
  series: MultiSeriesItem[]
  threshold?: { y1: number; y2?: number; fill?: string; stroke?: string }
  projection?: {
    data: { date: Date; value: number }[]
    stroke?: string
    target?: number
    showEndLabel?: boolean
    formatEndLabel?: (v: number) => string
  }
  stacked?: boolean
  label: string
  formatValue?: (v: number) => string
  formatX?: (d: Record<string, unknown>, index: number) => string
  compact?: boolean
  height?: number | string
  className?: string
}

/** Composed multi-series chart supporting areas, lines, bars and a projection. */
export function MultiSeriesChart({
  data: rows,
  xKey = 'date',
  series,
  threshold,
  projection,
  stacked = false,
  label,
  formatValue = (v) => String(Math.round(v)),
  formatX,
  compact = false,
  height = '100%',
  className,
}: MultiSeriesChartProps) {
  const reduced = useReduced()
  const data = useMemo(() => withDays(rows, xKey, projection), [rows, xKey, projection])
  const labels = useMemo(
    () =>
      data.map((row, i) => {
        if (formatX) return formatX(row, i)
        const v = row[xKey]
        return v instanceof Date ? v.toLocaleDateString() : String(v ?? '')
      }),
    [data, xKey, formatX],
  )
  const left = useMemo(() => axisRoom(data, series.map((s) => s.key), formatValue, stacked), [data, series, formatValue, stacked])
  const [box, ticks] = useTicks(labels, left)

  if (!data.length || !series.length) {
    return <div ref={box} className={className ? `viz-box ${className}` : 'viz-box'} style={{ height }} role="img" aria-label={label} />
  }

  const margin = compact ? { top: 6, right: 6, bottom: 6, left: 6 } : { top: 12, right: 30, bottom: 32, left }

  return (
    <div ref={box} className={className ? `viz-box ${className}` : 'viz-box'} style={{ height }} role="img" aria-label={label}>
      <ComposedChart
        data={data}
        xDataKey={xKey}
        stacked={stacked}
        margin={margin}
        aspectRatio=""
        style={{ height: '100%' }}
        animationDuration={reduced ? 0 : 420}
        yDomainTween={false}
      >
        {!compact && <Grid horizontal numTicksRows={4} />}
        {threshold && (
          <ReferenceArea
            y1={threshold.y1}
            y2={threshold.y2}
            fill={threshold.fill ?? 'var(--dng)'}
            fillOpacity={0.14}
            stroke={threshold.stroke ?? 'var(--dng)'}
            strokeStyle="dashed"
          />
        )}
        {series.map((s, i) => {
          const color = s.color ?? PALETTE[i % PALETTE.length]
          if (s.kind === 'bar') {
            return <SeriesBar key={s.key} dataKey={s.key} fill={color} radius={3} animate={!reduced} />
          }
          if (s.kind === 'area') {
            return (
              <Area
                key={s.key}
                dataKey={s.key}
                fill={color}
                stroke={color}
                fillOpacity={s.fillOpacity ?? 0.24}
                gradientToOpacity={0.02}
                strokeWidth={compact ? 1.75 : 2}
                connectNulls={false}
              />
            )
          }
          // An area without a fill: its curve never goes past the values, while the library's own line dips below zero.
          return <Area key={s.key} dataKey={s.key} fill={color} stroke={color} fillOpacity={0} gradientToOpacity={0} strokeWidth={compact ? 1.75 : 2.25} connectNulls={false} />
        })}
        {projection && projection.data.length >= 2 && (
          <ProjectionLine
            data={projection.data}
            stroke={projection.stroke ?? 'var(--g2)'}
            strokeDasharray="5,4"
            target={projection.target}
            showEndLabel={projection.showEndLabel}
            formatEndLabel={projection.formatEndLabel}
          />
        )}
        {!compact && <XAxis labels={labels} numTicks={ticks} />}
        {!compact && <YAxis numTicks={4} formatValue={formatValue} />}
        <ChartTooltip
          dateLabels={labels}
          datePillAnimation="static"
          content={({ point }) => (
            <div className="charttip">
              {series.map((s, i) => {
                const raw = point[s.key]
                const color = s.color ?? PALETTE[i % PALETTE.length]
                return (
                  <div key={s.key} className="charttip-row">
                    <span className="charttip-key">
                      <i className="charttip-dot" style={{ background: color }} />
                      {s.name}
                    </span>
                    <strong>{typeof raw === 'number' ? formatValue(raw) : '—'}</strong>
                  </div>
                )
              })}
            </div>
          )}
        />
      </ComposedChart>
    </div>
  )
}

export type ScatterSeriesItem = {
  key: string
  name: string
  color?: string
  radius?: number
}

export type OrbitScatterChartProps = {
  data: Record<string, unknown>[]
  xKey?: string
  series: ScatterSeriesItem[]
  formatValue?: (v: number) => string
  formatX?: (d: Record<string, unknown>, index: number) => string
  compact?: boolean
  height?: number | string
  label: string
  className?: string
}

/** Scatter plot with multi-category colored dots and locale-safe tooltip. */
export function OrbitScatterChart({
  data,
  xKey = 'date',
  series,
  formatValue = (v) => String(Math.round(v)),
  formatX,
  compact = false,
  height = '100%',
  label,
  className,
}: OrbitScatterChartProps) {
  const reduced = useReduced()
  const labels = useMemo(
    () =>
      data.map((row, i) => {
        if (formatX) return formatX(row, i)
        const v = row[xKey]
        return v instanceof Date ? v.toLocaleDateString() : String(v ?? '')
      }),
    [data, xKey, formatX],
  )
  const left = useMemo(() => axisRoom(data, series.map((s) => s.key), formatValue), [data, series, formatValue])
  const [box, ticks] = useTicks(labels, left)

  if (!data.length || !series.length) {
    return <div ref={box} className={className ? `viz-box ${className}` : 'viz-box'} style={{ height }} role="img" aria-label={label} />
  }

  const margin = compact ? { top: 6, right: 8, bottom: 8, left: 8 } : { top: 12, right: 30, bottom: 32, left }

  return (
    <div ref={box} className={className ? `viz-box ${className}` : 'viz-box'} style={{ height }} role="img" aria-label={label}>
      <ScatterChart
        data={data}
        xDataKey={xKey}
        margin={margin}
        aspectRatio="auto"
        className="wchart"
        animationDuration={reduced ? 0 : 420}
        yDomainTween={false}
      >
        {!compact && <Grid horizontal numTicksRows={4} />}
        {series.map((s, i) => {
          const color = s.color ?? PALETTE[i % PALETTE.length]
          return (
            <Scatter
              key={s.key}
              dataKey={s.key}
              fill={color}
              radius={s.radius ?? (compact ? 3.5 : 4.5)}
              animate={!reduced}
            />
          )
        })}
        {!compact && <XAxis labels={labels} numTicks={ticks} />}
        {!compact && <YAxis numTicks={4} formatValue={formatValue} />}
        <ChartTooltip
          dateLabels={labels}
          datePillAnimation="static"
          content={({ point }) => (
            <div className="charttip">
              {series.map((s, i) => {
                const raw = point[s.key]
                if (typeof raw !== 'number') return null
                const color = s.color ?? PALETTE[i % PALETTE.length]
                return (
                  <div key={s.key} className="charttip-row">
                    <span className="charttip-key">
                      <i className="charttip-dot" style={{ background: color }} />
                      {s.name}
                    </span>
                    <strong>{formatValue(raw)}</strong>
                  </div>
                )
              })}
            </div>
          )}
        />
      </ScatterChart>
    </div>
  )
}
