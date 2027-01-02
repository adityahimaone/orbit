// The dialogs of a provider, loaded when one is opened: those that take a key need its encryption.
import { type ComponentProps, lazy, Suspense } from 'react'

const load = () => import('../GatewayProviders')
const LazyKey = lazy(() => load().then((m) => ({ default: m.AddKey })))
const LazyImport = lazy(() => load().then((m) => ({ default: m.Import })))
const LazyCheck = lazy(() => import('../GatewayCheck').then((m) => ({ default: m.Check })))

export const Check = (p: ComponentProps<typeof LazyCheck>) => <Suspense><LazyCheck {...p} /></Suspense>
export const AddKey = (p: ComponentProps<typeof LazyKey>) => <Suspense><LazyKey {...p} /></Suspense>
export const Import = (p: ComponentProps<typeof LazyImport>) => <Suspense><LazyImport {...p} /></Suspense>
