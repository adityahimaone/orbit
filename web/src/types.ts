import type { Item, Node, Params, SourceState } from './format'

export type Devices = { nodes: Node[]; sources: SourceState[] }
export type Host = { name: string; status: number; cert_expires: number }
export type Cloudflare = {
  account: { zones: { name: string; status: string }[]; workers: { name: string; deployed_at?: string }[]; buckets: string[]; token_expires_on?: string } | null
  hosts: Host[]
  sources: SourceState[]
}
export type Repo = { name: string; url: string; alerts: number | null; ci: string | null }
export type GitHub = { data: { prs: { repo: string; title: string; url: string }[]; repos: Repo[] } | null; sources: SourceState[] }
export type Renewal = { id: number; name: string; due: string; cycle: 'once' | 'monthly' | 'yearly'; amount: string; days: number }
export type Renewals = { items: Renewal[] }
export type History = Record<string, [at: number, value: number][]>
export type Event = { at: number; kind: 'opened' | 'resolved' | 'audit'; module: string; code: string; params: Params; severity: string }
export type LogEntry = { id: string; at: number; log: 'audit' | 'sync' | 'attention' | 'dns'; module: string; source: string; actor: string; action: string; level: 'info' | 'warn' | 'error'; status: string; target: string; params: Params; via: string; hash: string; prev_hash: string }
export type LogPage = { entries: LogEntry[]; total: number; page: number; size: number }
export type Facets = { actions: string[]; sources: string[]; modules: string[] }
export type Snoozed = Item & { until: number }
export type Passkey = { id: string; label: string; created_at: number; used_at: number }
export type Session = { id: string; agent: string; created_at: number; last_seen_at: number; current: boolean }
export type Source = SourceState & { module: string; enabled: boolean; interval_seconds: number; push?: boolean }
export type Agent = { id: string; label: string; created_at: number; used_at: number }
export type Integration = { id: string; name: string; configured: boolean; env: string; scope: string }
export type Audit = { entries: { seq: number; at: number; actor: string; action: string; target: string }[]; intact: boolean }
export type Module = { id: string; enabled: boolean }
