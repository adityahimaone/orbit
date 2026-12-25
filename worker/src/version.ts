// Which code is live. A rollback, meant or not, is otherwise silent.
import type { Registry } from './registry.ts'

export async function version(reg: Registry) {
  const commit = reg.env.ORBIT_COMMIT ?? ''
  const latest = await reg.db.prepare('SELECT sha FROM deploys ORDER BY at DESC LIMIT 1').first<{ sha: string }>()
  // A commit that no deploy recorded yet is one that is going live right now, or one deployed by hand.
  const known = commit && (await reg.db.prepare('SELECT 1 FROM deploys WHERE sha = ?').bind(commit).first())
  return { commit: commit.slice(0, 7), latest: (latest?.sha ?? '').slice(0, 7), stale: !!known && latest!.sha !== commit }
}
