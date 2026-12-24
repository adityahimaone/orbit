import { Sources } from '../parts/Sources'
import { Table } from '../parts/Table'
import { useLive, type Devices as Data } from '../useLive'

export default function Devices() {
  const { data, error, now } = useLive<Data>('/api/m/devices/list')
  if (!data) return error ? <p role="alert">{error}</p> : <p className="m">Memuat</p>
  return (
    <>
      <h1>Perangkat</h1>
      <Sources sources={data.sources} now={now} error={error} />
      <section className="card"><Table nodes={data.nodes} stale={!!error || !data.sources.some((s) => s.state === 'live')} /></section>
    </>
  )
}
