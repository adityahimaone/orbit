import { Sources } from '../parts/Sources'
import { Table } from '../parts/Table'
import { useDevices } from '../useDevices'

export default function Devices() {
  const { data, error, now } = useDevices()
  if (!data) return error ? <p role="alert">{error}</p> : <p className="m">Memuat</p>
  return (
    <>
      <h1>Perangkat</h1>
      <Sources sources={data.sources} now={now} error={error} />
      <section className="card"><Table nodes={data.nodes} stale={!!error || data.sources.every((s) => s.state !== 'live')} /></section>
    </>
  )
}
