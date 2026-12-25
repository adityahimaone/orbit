// Loads the charts on demand: no @bklit/ui in the first load, so that stays under 200 KB gzip.
import { lazy, Suspense } from 'react'
import type { MultiSeriesChartProps, OrbitScatterChartProps, ThresholdAreaChartProps } from './charts'

export type { MultiSeriesItem } from './charts'

const Wait = ({ height }: { height: number | string }) => <div className="viz-skel" style={{ height }} aria-hidden="true" />

const LazyArea = lazy(() => import('./charts').then((m) => ({ default: m.ThresholdAreaChart })))
const LazyMulti = lazy(() => import('./charts').then((m) => ({ default: m.MultiSeriesChart })))
const LazyScatter = lazy(() => import('./charts').then((m) => ({ default: m.OrbitScatterChart })))

export const ThresholdAreaChart = (props: ThresholdAreaChartProps) => <Suspense fallback={<Wait height={props.height ?? '100%'} />}><LazyArea {...props} /></Suspense>
export const MultiSeriesChart = (props: MultiSeriesChartProps) => <Suspense fallback={<Wait height={props.height ?? '100%'} />}><LazyMulti {...props} /></Suspense>
export const OrbitScatterChart = (props: OrbitScatterChartProps) => <Suspense fallback={<Wait height={props.height ?? '100%'} />}><LazyScatter {...props} /></Suspense>
