export type SourceState = { source: string; state: 'live' | 'stale' | 'never'; ok_at: number; tried_at: number; error?: string }
export type Node = { name: string; os: string; online: boolean | null; load_avg: string | null; mem_pct: number | null; disk_pct: number | null }
export type Item = { key: string; module: string; severity: 'danger' | 'warn'; title: string; detail: string }

/** Age of data in words. `0` means the source never answered. */
export function age(at: number, now: number): string {
  if (!at) return 'belum pernah'
  const s = Math.max(0, Math.floor(now / 1000 - at))
  if (s < 60) return `${s} dtk lalu`
  if (s < 3600) return `${Math.floor(s / 60)} mnt lalu`
  if (s < 86400) return `${Math.floor(s / 3600)} jam lalu`
  return `${Math.floor(s / 86400)} hari lalu`
}

/** Unknown is "—", never 0. */
export const pct = (v: number | null) => (v === null ? '—' : `${Math.round(v)}%`)

export function status(n: Node): 'danger' | 'ok' | 'off' | 'unknown' {
  if (n.online === null) return 'unknown'
  if (!n.online) return 'off'
  return (n.disk_pct ?? 0) >= 90 ? 'danger' : 'ok'
}

export const statusLabel = { danger: 'Bahaya', ok: 'Sehat', off: 'Mati', unknown: 'Tidak diketahui' }
