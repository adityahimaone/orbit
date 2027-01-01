// What vault_map and vault_status of braind answer, shared by the worker and the page.

/** slug, title, folder index, domain, updated (days since 1970), file name */
export type VaultNote = [string, string, number, string, number, string]
export type VaultMap = { version: string; taxonomy: { id: string; label: string; color: string }[]; folders: string[]; notes: VaultNote[]; links: [number, number][] }
export type VaultDevice = { id: string; name: string; platform: string; role: string; state: 'synced' | 'syncing' | 'behind' | 'offline' | 'conflict' | 'never' | 'idle'; last_sync_seq: number; progress_pct: number; last_seen_at: string
  /** From braind with folder counts. An older one leaves them out. */
  last_synced_at?: string | null; last_error?: string | null; pending_ops?: number; app_version?: string | null }
export type VaultStatus = { head_seq: number; total_notes: number; inbox: number; triage: number; proposals: number; conflicts: number; devices: VaultDevice[]
  /** Notes per top-level folder of the hub, and how many Orbit's token may list. */
  folders?: { folder: string; total: number; visible: number }[]
  /** Notes in folders whose name Orbit does not keep. */
  held_back?: number }

/** Reachable, but Obsidian has not had everything for this long. */
export const STALE_AFTER = 1800
export const isStale = (d: VaultDevice, now: number) =>
  d.state === 'idle' && d.last_synced_at !== undefined && now - (Date.parse(d.last_synced_at ?? '') || 0) > STALE_AFTER * 1000

/** Per folder: what the hub holds, what the token may list, and what this page shows. */
export function vaultCheck(status: VaultStatus, map: VaultMap) {
  const shown = new Map<string, number>()
  for (const n of map.notes) {
    const path = map.folders[n[2]] ?? ''
    const top = path.split('/')[0]
    shown.set(top, (shown.get(top) ?? 0) + 1)
  }
  return (status.folders ?? []).map((f) => ({ ...f, shown: shown.get(f.folder) ?? 0 }))
}

export const isSkill = (folder: string) => /(^|\/)skills(\/|$)/i.test(folder)

/** The notes and links a graph shows. Skills and notes without a link are left out unless asked for. */
export function graphOf(map: VaultMap, show: { skills: boolean; unlinked: boolean }) {
  const kept = map.notes.map((n) => show.skills || !isSkill(map.folders[n[2]] ?? ''))
  const links = map.links.filter(([a, b]) => kept[a] && kept[b])
  const degree = new Array<number>(map.notes.length).fill(0)
  for (const [a, b] of links) { degree[a]++; degree[b]++ }
  const nodes = map.notes.flatMap((_, i) => (kept[i] && (show.unlinked || degree[i]) ? [i] : []))
  return { nodes, links, degree, unlinked: kept.filter((k, i) => k && !degree[i]).length }
}

/** A note and what it links to, one step out. */
export function around(map: VaultMap, note: number) {
  const links = map.links.filter(([a, b]) => a === note || b === note)
  return { nodes: [...new Set([note, ...links.flat()])], links }
}

/** Positions from a small force layout, run once. Deterministic, so the picture does not jump. */
export function layout(nodes: number[], links: [number, number][]): Map<number, { x: number; y: number }> {
  const n = nodes.length
  const x = new Float32Array(n), y = new Float32Array(n), dx = new Float32Array(n), dy = new Float32Array(n)
  const index = new Map(nodes.map((id, i) => [id, i]))
  const edges = links.flatMap(([a, b]) => (index.has(a) && index.has(b) ? [[index.get(a)!, index.get(b)!]] : []))
  // A sunflower spiral spreads the start evenly.
  for (let i = 0; i < n; i++) { const r = 14 * Math.sqrt(i + 0.5), t = i * 2.399963; x[i] = r * Math.cos(t); y[i] = r * Math.sin(t) }
  // Fewer rounds for a large graph keeps the work near the same.
  const rounds = n > 1 ? Math.max(30, Math.min(250, Math.floor(30_000_000 / (n * n)))) : 0
  for (let step = 0; step < rounds; step++) {
    const cool = 1 - step / rounds
    dx.fill(0); dy.fill(0)
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const ex = x[i] - x[j], ey = y[i] - y[j], f = 900 / (ex * ex + ey * ey + 1)
      dx[i] += ex * f; dy[i] += ey * f; dx[j] -= ex * f; dy[j] -= ey * f
    }
    for (const [a, b] of edges) {
      const ex = x[b] - x[a], ey = y[b] - y[a], d = Math.hypot(ex, ey) || 1, f = ((d - 50) / d) * 0.08
      dx[a] += ex * f; dy[a] += ey * f; dx[b] -= ex * f; dy[b] -= ey * f
    }
    for (let i = 0; i < n; i++) {
      dx[i] -= x[i] * 0.02; dy[i] -= y[i] * 0.02
      const d = Math.hypot(dx[i], dy[i]) || 1, move = Math.min(d, 24 * cool)
      x[i] += (dx[i] / d) * move; y[i] += (dy[i] / d) * move
    }
  }
  return new Map(nodes.map((id, i) => [id, { x: x[i], y: y[i] }]))
}
