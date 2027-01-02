// The dialogs that take a provider key, with the encryption they need, loaded when one is opened.
import { type ComponentProps, lazy, Suspense } from 'react'

const load = () => import('../GatewayProviders')
const LazyKey = lazy(() => load().then((m) => ({ default: m.AddKey })))
const LazyImport = lazy(() => load().then((m) => ({ default: m.Import })))

export const AddKey = (p: ComponentProps<typeof LazyKey>) => <Suspense><LazyKey {...p} /></Suspense>
export const Import = (p: ComponentProps<typeof LazyImport>) => <Suspense><LazyImport {...p} /></Suspense>
