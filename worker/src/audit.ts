// Append-only, hash-chained log. The hash input is byte-for-byte what the earlier Go server
// produced (encoding/json of [prev, seq, at, actor, action, target]), so an imported chain
// keeps verifying.
import { sha256 } from './util.ts'

export function chainHash(prev: string, seq: number, at: number, actor: string, action: string, target: string) {
  // Go escapes these five characters inside JSON strings; JSON.stringify does not.
  const s = JSON.stringify([prev, seq, at, actor, action, target]).replace(/[<>&\u2028\u2029]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
  return sha256(s)
}

type Row = { seq: number; at: number; actor: string; action: string; target: string; prev_hash: string; hash: string }

/** Appends one entry. Callers must not perform the action if this throws. */
export async function record(db: D1Database, at: number, actor: string, action: string, target: string) {
  for (let attempt = 0; ; attempt++) {
    const last = await db.prepare('SELECT seq, hash FROM audit ORDER BY seq DESC LIMIT 1').first<Row>()
    const seq = (last?.seq ?? 0) + 1
    const prev = last?.hash ?? ''
    try {
      await db.prepare('INSERT INTO audit VALUES (?,?,?,?,?,?,?)').bind(seq, at, actor, action, target, prev, chainHash(prev, seq, at, actor, action, target)).run()
      return
    } catch (e) {
      // Another request took this seq first; chain onto it instead.
      if (attempt >= 5 || !/UNIQUE|constraint/i.test(String(e))) throw e
    }
  }
}

/** True when every entry links to the one before it. Removal of the newest rows is not detectable. */
export async function intact(db: D1Database) {
  let want = 0
  let prev = ''
  for (;;) {
    const { results } = await db.prepare('SELECT * FROM audit WHERE seq > ? ORDER BY seq LIMIT 1000').bind(want).all<Row>()
    for (const r of results) {
      if (r.seq !== ++want || r.prev_hash !== prev || r.hash !== chainHash(prev, r.seq, r.at, r.actor, r.action, r.target)) return false
      prev = r.hash
    }
    if (results.length < 1000) return true
  }
}

export async function entries(db: D1Database, before: number, limit: number) {
  const { results } = await db.prepare('SELECT seq, at, actor, action, target FROM audit WHERE ?1 = 0 OR seq < ?1 ORDER BY seq DESC LIMIT ?2').bind(before, limit).all()
  return results
}
