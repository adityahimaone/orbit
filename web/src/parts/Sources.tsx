import { age, type SourceState } from '../format'

export function Sources({ sources, now, error }: { sources: SourceState[]; now: number; error: string }) {
  return (
    <>
      {error && <p role="alert" className="banner">Gagal mengambil data. Yang tampil adalah data lama, bukan data langsung. {error}</p>}
      {!sources.length && !error && <p className="m pad">Sumber belum diatur di server.</p>}
      <ul className="sources">
        {sources.map((s) => (
          <li key={s.source}>
            <i className={`dot ${s.state === 'live' && !error ? 'ok' : 'unknown'}`} />
            {s.source}: {age(s.ok_at, now)}{s.state === 'stale' && ' (STALE)'}{s.error && `, gagal: ${s.error}`}
          </li>
        ))}
      </ul>
    </>
  )
}
