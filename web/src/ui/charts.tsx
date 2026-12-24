// The only place bklit is imported. It is about 100 KB, so load this file lazily and only
// where someone opened a detail view. Colours come from the Kokpit tokens in theme.css.
import '@bklit/ui/styles.css'
import { Area, AreaChart, ChartTooltip, Grid, XAxis, YAxis } from '@bklit/ui'
import { useMemo } from 'react'

export type Point = { at: number; value: number | null }

/** Values over time. A null value stays a gap; the line never crosses missing data. */
export default function TimeChart({ points, name, label, format, tick }: {
  points: Point[]; name: string; label: string; format: (v: number) => string; tick: (at: number) => string
}) {
  const data = useMemo(() => points.map((p) => ({ date: new Date(p.at * 1000), value: p.value })), [points])
  const labels = useMemo(() => points.map((p) => tick(p.at)), [points, tick])
  return (
    <div className="bigchart" role="img" aria-label={label}>
      <AreaChart data={data} margin={{ top: 12, right: 12, bottom: 34, left: 58 }} aspectRatio="auto" style={{ height: '100%' }} animationDuration={500} yDomainTween={false}>
        <Grid horizontal numTicksRows={4} />
        <Area dataKey="value" fill="var(--act)" fillOpacity={0.22} strokeWidth={2} connectNulls={false} />
        <XAxis labels={labels} numTicks={5} />
        <YAxis numTicks={4} formatValue={format} />
        {/* The built-in header writes dates in English only, so the box shows the value and the pill the time. */}
        <ChartTooltip
          dateLabels={labels} datePillAnimation="static"
          content={({ point }) => <div className="charttip"><span>{name}</span><strong>{typeof point.value === 'number' ? format(point.value) : '—'}</strong></div>}
        />
      </AreaChart>
    </div>
  )
}
