import { Sources } from '../parts/Sources'
import { Repos } from '../parts/views'
import { useLive, type GitHub as Data } from '../useLive'

export default function GitHub() {
  const { data, error, now } = useLive<Data>('/api/m/github/list')
  if (!data) return error ? <p role="alert">{error}</p> : <p className="m">Memuat</p>
  return (
    <>
      <h1>GitHub</h1>
      <Sources sources={data.sources} now={now} error={error} />
      <section className="card"><Repos data={data} /></section>
    </>
  )
}
