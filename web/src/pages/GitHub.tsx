import { useLive } from '../live'
import type { GitHub as Data } from '../types'
import { Card, Empty, Load, Sources, Status } from '../ui/kit'

export default function GitHub() {
  const q = useLive<Data>('/api/m/github/list')
  return (
    <>
      <div className="headline"><div><h1>GitHub</h1><p className="m">PR, CI, dan temuan Dependabot. Baca saja.</p></div></div>
      <Load q={q} rows={6}>
        {({ data, sources }) => (
          <>
            <Sources sources={sources} now={Date.now()} />
            {!data ? <Empty>Belum ada data GitHub yang masih baru.</Empty> : (
              <div className="cols">
                <Card title="PR terbuka" note={`${data.prs.length} PR`}>
                  {!data.prs.length && <Empty>Tidak ada PR terbuka.</Empty>}
                  <ul className="list">
                    {data.prs.map((p) => <li key={p.url}><a href={p.url} target="_blank" rel="noreferrer">{p.title}</a><span className="m">{p.repo}</span></li>)}
                  </ul>
                </Card>
                <Card title="Repo terbaru">
                  <div className="scroll">
                    <table>
                      <thead><tr><th>Repo</th><th>CI</th><th className="num">Temuan tinggi</th></tr></thead>
                      <tbody>
                        {data.repos.map((r) => (
                          <tr key={r.name}>
                            <th scope="row"><a href={r.url} target="_blank" rel="noreferrer">{r.name}</a></th>
                            <td><Status s={r.ci === 'failure' ? 'danger' : r.ci === 'success' ? 'ok' : 'unknown'} label={r.ci === 'success' ? 'Lolos' : r.ci === 'failure' ? 'Gagal' : r.ci ?? 'Tidak ada'} /></td>
                            <td className="num">{r.alerts ?? '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
              </div>
            )}
          </>
        )}
      </Load>
    </>
  )
}
