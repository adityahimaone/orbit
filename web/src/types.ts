import type { VaultMap, VaultStatus } from './vaultMap'
import type { Item, Node, Params, SourceState } from './format'
import type { Kind } from './context'
import type { CardMode, CardStatus } from './kanban'
import type { Slot } from './ui/strip'

export type AppState = 'up' | 'degraded' | 'down' | 'unknown' | 'paused'
export type Totals = Record<string, number>
export type Computer = {
  name: string; at: number; state: 'live' | 'stale'
  rows: { day: string; tool: string; model: string; input: number; cache_read: number; cache_write: number; output: number; cost: number; unpriced: number; savings: number; cost_input: number; cost_cache_read: number; cost_cache_write: number; cost_output: number }[]
  tools: { tool: string; sessions: number }[]
  balances: { name: string; currency: string; total: number }[]
  problems: { tool: string; code: 't3_missing' | 't3_not_running' | 't3_failed' | 'unreadable' | 'access_needed' | 'balance_failed' | 'too_many' }[]
}
export type Costs = {
  computers: Computer[]
  now: number; month: string; average: Totals; next: Totals; unread: number; ai: SourceState
  items: { id: number; name: string; cycle: 'once' | 'monthly' | 'yearly'; due: string; amount: string; currency: string | null; monthly: number | null }[]
  usage: { days: { day: string; requests: number; tokens: number; cost: number }[]; models: { model: string; provider: string; requests: number; input: number; output: number; cost: number }[] } | null
}
export type Unit = { name: string; active: string; sub: string; since: number | null; restarts: number | null; memory: number | null; state: 'ok' | 'bad' | 'unknown' }
export type Timer = { name: string; active: string; result: string; last: number | null; next: number | null; state: 'ok' | 'bad' | 'unknown' }
export type AppMonitor = {
  id: string; name: string; grp: 'vps' | 'cloudflare' | 'other'; url: string; unit: string | null; slow_ms: number; fail_after: number; enabled: boolean; position: number
  expect: { field?: string; equals?: string; word?: string; date?: string; days?: number }
  state: AppState; cause: string; detail: string; since: number; at: number; ms: number | null; fails: number; inside: Unit | null
  uptime: { pct: number | null; coverage: number }; p95: number | null; days: Slot[]; recent: Slot[]
  script: string | null; budget: { target: number; allowed: number; used: number } | null
  day: { cpu: number | null; mem: number | null; mem_max: number | null; restarts: number } | null; deployed_at: string | null; cert_expires: number | null
}
export type Apps = { monitors: AppMonitor[]; units: Unit[]; timers: Timer[]; maintenance: { id: number; monitor: string; starts_at: number; ends_at: number; note: string }[]; max_monitors: number; slow_ms: number; workers: string[]; sources: SourceState[] }
export type AppSeries = { step: number; points: [at: number, ms: number | null, good: number, degraded: number, down: number, maintenance: number][]; avg: number | null; p95: number | null; pct: number | null; coverage: number }
export type Incident = { id: number; state: 'degraded' | 'down'; cause: string; detail: string; opened_at: number; closed_at: number | null }
export type Devices = { nodes: Node[]; sources: SourceState[]; disk_limit: number; power?: import('./parts/Power').Target[]; terminals?: import('./parts/Terminals').Host[] }
export type Host = { name: string; status: number; cert_expires: number }
export type Cloudflare = {
  account: { zones: { name: string; status: string }[]; workers: { name: string; deployed_at?: string }[]; buckets: string[]; token_expires_on?: string } | null
  hosts: Host[]
  sources: SourceState[]
  cert_notice: number
}
export type Repo = { name: string; url: string; alerts: number | null; ci: string | null }
export type GitHub = { data: { prs: { repo: string; title: string; url: string }[]; repos: Repo[] } | null; ignored: string[]; sources: SourceState[]; actions?: { minutes: number | null; error: string; tried_at: number } }
export type Renewal = { id: number; name: string; due: string; cycle: 'once' | 'monthly' | 'yearly'; amount: string; days: number; vault_url: string }
export type Renewals = { items: Renewal[] }
export type History = Record<string, [at: number, value: number][]>
export type Event = { at: number; kind: 'opened' | 'resolved' | 'audit'; module: string; code: string; params: Params; severity: string }
export type LogEntry = { id: string; at: number; log: 'audit' | 'sync' | 'attention' | 'dns' | 'alert'; module: string; source: string; actor: string; action: string; level: 'info' | 'warn' | 'error'; status: string; target: string; params: Params; via: string; hash: string; prev_hash: string }
export type LogPage = { entries: LogEntry[]; total: number; page: number; size: number }
export type Facets = { actions: string[]; sources: string[]; modules: string[] }
export type Snoozed = Item & { until: number }
export type Passkey = { id: string; label: string; created_at: number; used_at: number }
export type Session = { id: string; agent: string; created_at: number; last_seen_at: number; current: boolean }
export type Source = SourceState & { module: string; enabled: boolean; interval_seconds: number; push?: boolean; delayed?: boolean }
export type JevAnswer =
  | { type: 'choice'; choice: string; confidence: number; probabilities: Record<string, number> }
  | { type: 'score'; score: number; confidence: number; probabilities: Record<string, number> }
  | { type: 'noul'; noul: number }
export type JevCall = { id: number; at: number; caller: string; feature: string; model: string; tokens_in: number; ms: number; outcome: string; confidence_min: number | null; answers: Record<string, JevAnswer> }
export type JevView = { configured: boolean; model: string; models: string[]; price: number; sure: number; caps: { calls: number; tokens: number }; today: { calls: number; tokens: number }; p95: number | null; days: { day: string; feature: string; calls: number; errors: number; tokens_in: number; low: number }[]; sources: SourceState[] }
export type Upstream = { id: string; cut: boolean; reason: '' | 'auth' | 'rate' | 'down' | 'owner'; since: number; retry_at: number | null; by_owner: boolean; failures: number }
export type Agent = { id: string; label: string; scopes: string; created_at: number; used_at: number }
export type Connection = { id: string; name: string; url: string; machine: string | null; auth: 'none' | 'bearer' | 'oauth'; place: string; kind: '' | 'api'; vault_url: string; outside: boolean; app: string; created_at: number; has_secret: boolean; expires_at: number | null; enabled: boolean; protocol: string; server: string; checked_at: number; ok_at: number; error: string }
export type Tool = { connection: string; name: string; description: string; hash: string; policy: 'allow' | 'ask' | 'block'; dangerous: boolean; read_only: boolean; state: 'new' | 'ok' | 'changed' | 'gone'; verdict: 'allow' | 'ask' | 'block' | 'review'; forbidden: boolean; rule: string }
export type ToolRule = { pattern: string; policy: Tool['policy'] }
export type ToolDefinition = { title?: string; description: string; inputSchema: unknown; annotations?: Record<string, unknown> }
export type HubAgent = { id: string; name: string; client: string; connections: string[]; only_tools: string[]; direct: boolean; cautious: boolean; trusted: boolean; confirm_destructive: boolean; browser: boolean; enabled: boolean; expired: boolean; expires_at: number | null; used_at: number; created_at: number; calls: number; link?: { machine: string; app: string; ok_at: number; error: string; error_at: number } }
export type Approval = { id: string; agent: string; connection: string; tool: string; dangerous: boolean; caution: boolean; changed: boolean; created_at: number; expires_at: number; args: Record<string, unknown> | null }
export type ToolCall = { id: number; at: number; agent: string; connection: string; tool: string; outcome: string; ms: number; bytes: number }
export type SavedView = { id: string; name: string; connection: string; tool: string; every: number; tried_at: number; ok_at: number; error: string; stale: boolean }
export type Machine = { id: string; name: string; enabled: boolean; online: boolean; version: string; desk: '' | 'read' | 'write' | 'words'; seen_at: number; created_at: number; servers: { name: string; kind: 'command' | 'http' | 'socket'; hash: string; connection: string | null; changed: boolean }[] }
export type CatalogueApp = { id: string; name: string; url: string; access: 'oauth' | 'client' | 'document' | 'token' | 'none' | 'later'; help?: string }
/** An app to add. One that was pasted brings its key and where that goes. */
export type NewApp = CatalogueApp & { token?: string; place?: string }
export type SkillInfo = { name: string; description: string; enabled: boolean; source: string; updated_at: number; files: number }
export type SkillImport = { name: string; description: string; source: string; sender: string; files: number; known: boolean; at: number; hash: string; scripts: number; runs: boolean }
export type OAuthClient = { issuer: string; client_id: string; source: 'auto' | 'manual'; created_at: number }
export type Tools = { catalogue: CatalogueApp[]; clients: OAuthClient[]; callback: string; document_ready: boolean; machines: Machine[]; vault: boolean; agents_ready: boolean; agents: HubAgent[]; max_connections: number; connections: Connection[]; tools: Tool[]; rules: ToolRule[]; sources: SourceState[] }
export type AlertConfig = { configured: boolean; enabled: boolean; sent_at: number; error: string }
export type Integration = { id: string; name: string; configured: boolean; env: string; scope: string }
export type Audit = { entries: { seq: number; at: number; actor: string; action: string; target: string }[]; intact: boolean }
export type Module = { id: string; enabled: boolean }
export type VaultCheck = { at: number; total: number; reused: number; weak: number; old: number; no_totp: number; plain_http: number; leaked: number | null }
type One = string | number | boolean
/** A setting as the server defines it, with its current value. `ignored`: the stored value is not a choice any more. `max`: a list of names, drawn by its own page. */
export type Setting = { key: string; options: One[]; default: One | string[]; value: One | string[]; max?: number; unit?: 'duration' | 'days' | 'hour' | 'percent' | 'ms' | 'count' | 'mb'; safer?: 'first' | 'last'; ignored: boolean }
export type Rotation = { id: number; url: string; label: string; due: string; every: number; days: number }
type ByMetric<T> = Partial<Record<'leaked' | 'reused' | 'weak' | 'old' | 'plain_http' | 'no_totp', T>>
export type Vault = {
  checks: VaultCheck[]; sources: SourceState[]
  leaks: { at: number; value: number } | null
  first: ByMetric<number | null>; targets: ByMetric<number>; steps: ByMetric<{ done_at: number; count_then: number | null }>
  rotations: Rotation[]
}

export type T3Thread = { id: string; project: string; title: string; status: string; model: string; mode: string; items: number; pr: string | null; updated: string }
export type T3Project = { id: string; title: string }
/** `at` is when the threads were read; `error` means the last try failed and they are old. */
export type T3Connection = { id: string; name: string; enabled: boolean; link: boolean; can: { start: boolean; send: boolean; stop: boolean; read: boolean; projects: boolean }; projects: T3Project[]; at: number; error: string; threads: T3Thread[] }
export type T3 = { hub: boolean; max: number; sources: SourceState[]; connections: T3Connection[] }
export type T3Options = { hidden: number; projects: (T3Project & { git: boolean })[]; models: { provider: string; model: string; label: string }[] }
export type T3Detail = { thread: T3Thread; earlier: boolean; messages: { id: string; from: 'you' | 'agent'; text: string; cut: boolean; at: string }[] }

export type KanbanBoard = { id: string; name: string; emoji: string; archived_at: number; agents: 'none' | 'read' | 'write' }
export type KanbanBoards = { boards: (KanbanBoard & { cards: number; open: number })[] }
export type KanbanCard = { id: string; board_id: string; parent_id: string | null; title: string; status: CardStatus; mode: CardMode; machine: string; workspace: string; harness: string; model: string; effort: string; base: string; engine: string; branch: string; fallback: string; priority: number; due: string; labels: string[]; skills: string[]; interview: boolean; version: number; created_at: number; updated_at: number; needs: string[] }
export type KanbanAsked = { question: string; options: string[]; recommended?: string; why?: string; multiple?: boolean }
export type KanbanQuestion = KanbanAsked & { more?: KanbanAsked[] }
export type KanbanProgress = { now?: string; done?: number; total?: number; tools?: number; add?: number; del?: number; files?: number; passed?: number; failed?: number; asks?: { id: string; tool: string }[]; at?: number; cut?: boolean; omitted?: number; paths?: string[]; merged?: number; applied?: number; conflict?: string }
export type KanbanFace = { id: string; machine: string; machine_name: string; workspace: string; harness: string; model: string; state: KanbanRunState; code: string; started_at: number; ended_at: number; branch: string; approved_at: number; pushed_at: number; question: KanbanQuestion | null; progress: KanbanProgress }
export type KanbanView = { board: KanbanBoard; cards: (KanbanCard & { comments: number; waiting: boolean; run: KanbanFace | null })[] }
export type KanbanOpenQuestion = { id: string; card_id: string; title: string; board_id: string; board: string; emoji: string; machine_name: string; workspace: string; harness: string; interview: boolean; round: number; summary: string; ended_at: number; question: KanbanQuestion }
export type KanbanQuestions = { questions: KanbanOpenQuestion[] }
export type KanbanRunState = 'queued' | 'running' | 'done' | 'failed' | 'stopped'
export type KanbanRunInfo = { engine?: string; recheck?: boolean; id: string; machine: string; workspace: string; harness: string; model: string; effort: string; usage?: KanbanUsage | null; pushed_at: number; compare: string; permission: string; state: KanbanRunState; code: string; summary: string; denied: string[]; created_at: number; started_at: number; ended_at: number; branch: string; approved_at: number; question: KanbanQuestion | null; progress: KanbanProgress; attempt: number; waiting: number }
export type KanbanUsage = { in: number; out: number; turns: number; cost: number }
export type KanbanRunEvent = { base?: string; steps?: { text: string; state: string }[]; usage?: KanbanUsage; seq: number; kind: 'queued' | 'started' | 'text' | 'tool' | 'plan' | 'check' | 'ask' | 'answered' | 'note' | 'diff' | 'done'; at?: number; ok?: boolean; ask?: string; text?: string; tool?: string; code?: string }
export type KanbanRunLog = { run: KanbanRunInfo; events: KanbanRunEvent[]; online: boolean }
export type KanbanHarness = { id: string; version: string; models: { id: string; label: string }[]; efforts: string[] }
export type KanbanTargets = { machines: { id: string; name: string; online: boolean; busy?: number; harnesses?: KanbanHarness[]; off?: string[]; workspaces: { id: string; harness: string[]; permission: string; checks?: number; push?: boolean; merge?: boolean; local?: boolean; git?: boolean; herdr?: boolean; flow?: boolean; settle?: boolean; defaults?: { harness: string; model: string; effort: string } }[] }[] }
export type KanbanBranches = { branches: { name: string; date: string; local?: boolean }[]; current: string; fetched: boolean }
export type KanbanAgentsFile = { content: string; exists: boolean; hash: string }
export type KanbanWorkspaces = KanbanTargets & { recent: { machine: string; workspace: string; runs: number; last: number }[] }
export type KanbanListedRun = { id: string; card_id: string; machine: string; machine_name: string; workspace: string; harness: string; state: string; code: string; created_at: number; question: string; title: string; status: CardStatus; board_id: string; board: string; emoji: string }
export type KanbanOverview = { waiting: KanbanListedRun[]; active: KanbanListedRun[]; recent: KanbanListedRun[] }
export type KanbanLimits = { harness: string; enabled: boolean; day: number; at_once: number; minutes: number; turns: number; budget: number; models: string[]; quiet_from: string; quiet_to: string; tz: string }
export type KanbanComputers = { machines: (KanbanTargets['machines'][number] & { host?: string; manage: string; version: string; seen_at: number; parallel: number; limits?: KanbanLimits[]; stats: { harness: string; done: number; failed: number; stopped: number; active: number; last_failure: { code: string; at: number } | null }[] })[] }
export type KanbanDetail = KanbanCard & {
  runs: KanbanRunInfo[]
  flow?: { state: 'going' | 'stuck' | 'stopped' | 'done' } | null
  parts?: { id: string; title: string; status: CardStatus; joined: number }[]
  files: { id: number; name: string; size: number }[]
  prompt: string; acceptance: string; comments: { id: number; author: string; body: string; at: number }[]
  events: { id: number; actor: string; kind: string; data: { from?: CardStatus; to?: CardStatus; title?: string; fields?: string[] }; at: number }[]
}
export type KanbanFound = { cards: { id: string; title: string; board_id: string; board: string }[] }

export type UsageQuery = { query: string; runs: number; rowsRead: number; rowsWritten: number; rowsReturned: number; ms: number }
export type Usage = {
  configured: boolean; sources: SourceState[]; errors: Record<string, string>; writes: UsageQuery[]; reads: UsageQuery[]
  limits: { metric: string; limit: number; per: 'day' | 'month' | 'total'; used: number | null }[]
  days: { day: string; data: Record<string, number | Record<string, number>> }[]
}

export type Version = { commit: string; latest: string; stale: boolean }

export type MailCategory = 'security' | 'money' | 'dev' | 'personal' | 'newsletter' | 'promotion' | 'social' | 'other'
export type MailLevel = 'urgent' | 'important' | 'normal' | 'low'
export type Mail = { account: string; thread: string; at: number; from: string; subject: string; snippet?: string; unread: boolean; done: boolean; category: MailCategory; level: MailLevel; reason: string; rule?: string; confidence: number | null; review: boolean; facts: string[]; due?: string }
export type MailAccount = { id: string; name: string; kind: 'personal' | 'work'; jev: boolean; synced_at: number; error: string; stale: boolean; missing: string[] }
export type MailRule = { id: number; field: 'from' | 'domain' | 'subject'; op: 'is' | 'contains'; value: string; category: MailCategory; level: MailLevel; hits: number }
export type MailView = { accounts: MailAccount[]; free: { id: string; name: string }[]; jev_ready: boolean; vault: boolean; rules: MailRule[]; keep_days: number; digest: { counts: { account: string; category: MailCategory; level: MailLevel; review: number; n: number; unread: number }[]; top: Mail[] } }
export type MailBody = { messages: { from: string; to: string[]; date: string; subject: string; body: string; html?: string; url?: string; cut: boolean }[] }

export type NoticeCategory = 'security' | 'system' | 'email' | 'data' | 'agents'
export type NoticeView = {
  open: (Item & { category: NoticeCategory; at: number; unread: boolean })[]
  notices: { id: number; at: number; category: NoticeCategory; module: string; level: string; code: string; params: Params; times: number; href: string; unread: boolean }[]
  muted: string[]
  unread: number
  actionable: number
}

export type DbProblem = { code: string; severity: 'danger' | 'warn' | 'info'; params?: Record<string, string | number> }
export type Db = { id: string; provider: 'cloudflare' | 'turso' | 'custom'; kind: string; name: string; named: boolean; hidden: boolean; apps: string[]; region?: string; group?: string; host?: string; tables?: number; indexes?: number; ms?: number; error?: string; reads: number | null; writes: number | null; bytes: number | null; spark: number[]; at: number; problems: DbProblem[]; full?: number; managed?: boolean; copyable?: boolean; backup?: DbBackup }
export type DbBackup = { id: number; source: string; name: string; target: string; how: 'schedule' | 'manual'; status: 'running' | 'ok' | 'failed' | 'deleted'; at: number; finished: number | null; tables: number; rows: number; bytes: number | null; error: string; checked: number | null; readable: boolean | null }
export type DbTableList = { tables: { name: string; rows: number | null }[]; error: string; at: number | null }
type DbShare = { storage: number; reads: number; writes: number }
export type DbMigration = { databases: { id: string; name: string; bytes: number | null; readsDay: number | null; writesDay: number | null; days: number; tables: { name: string; rows: number }[] }[]; advice: 'stay' | 'consider' | 'neither'; tight: keyof DbShare; d1: DbShare; turso: DbShare }
export type DbView = { databases: Db[]; sources: SourceState[]; apps: string[]; statements: string[]; allowances: { provider: string; metric: string; used: number; limit: number; per: 'day' | 'month' | 'total' }[]; turso: boolean; cloudflare: boolean; vault: boolean; backups: DbBackup[]; schedule: { source: string; next_at: number }[]; account: string }
export type DbDetail = { database: Db; days: { day: string; reads?: number; writes?: number; bytes?: number }[]; limit: Record<string, number>; events: { at: number; action: string; params: Record<string, string> }[] }
export type DbStatements = { statements: { query: string; rowsRead: number; rowsWritten: number; rowsReturned?: number; runs?: number }[]; failed: boolean }

export type ContextProposal = { id: string; agent: string; kind: Kind; project: string; text: string; replaces: string; old_text: string; reason: string; caution: boolean; state: 'open' | 'approved' | 'written' | 'rejected'; created_at: number; decided_at: number; line: string }
export type ContextData = {
  hub: boolean; folder: string; connection: string; write: 'ready' | 'unsupported' | 'blocked'; sources: SourceState[]; agents: { name: string; last: number | null }[]
  connections: { id: string; name: string; enabled: boolean; can_read: boolean }[]
  files: { name: string; found: boolean; blocked: string; body: string }[]
  memories: { id: string; kind: Kind; text: string; project?: string; from?: string; pinned: boolean }[]
  proposals: ContextProposal[]
}

export type ContextPack = { chars: number; more?: string } & Record<string, unknown>
export type VaultView = { available: boolean; server: string; can_sync: boolean; sources: SourceState[]; status: VaultStatus | null; map: VaultMap | null }
export type VaultNoteText = { slug: string; path: string; title: string; blocked: boolean; markdown: string }

export type Finding = {
  fp: string; target_kind: 'repo' | 'host' | 'orbit'; target: string; kind: 'vuln' | 'malware' | 'secret' | 'update' | 'reboot' | 'port' | 'auth' | 'supply' | 'expiry' | 'posture' | 'tripwire'
  title: string; location: string; fix: string; advisory: string; cve: string; package: string; epss: number | null; first_seen: number; card_id: string
  tier: 'now' | 'week' | 'later'; rule: 'secret' | 'malware' | 'tripwire' | 'kev' | 'exposed_admin' | 'exposed' | 'fix_ready' | 'update_old' | 'weakness' | 'jev' | 'other'
  muted: { reason: string; until: number } | null
}
export type SecurityData = {
  verdict: 'exposed' | 'clear' | 'unknown'; counts: { now: number; week: number; later: number }; findings: Finding[]; muted: Finding[]; total: number
  coverage: { check: string; target: string; ok_at: number; error: string; fresh: boolean }[]
  fixed: { title: string; target: string; package: string; resolved_at: number }[]; median_fix: number | null
  days: { day: string; now: number; week: number; later: number }[]
  targets: { name: string; kind: string; exposure: 'public' | 'tailnet' | 'local' }[]; inventory: { target: string; n: number }[]
  secrets: { id: number; name: string; place: string; exposed_at: number; rotated_at: number }[]
  steps: { playbook: string; step: string }[]; tripwires: { id: string; label: string; hit_at: number }[]
}

/** Points are [time, cpu, memory, tasks, disk, in, out, restarts]; the VPS has only cpu and memory. */
export type AppUsage = { unit: string | null; points: (number | null)[][] | null; host: (number | null)[][] }
/** Worker points are [time, requests, errors, CPU ms p50, p99]; traffic points [time, requests, visits, bytes]. */
export type AppEdge = { configured: boolean; script: string | null; worker: (number | null)[][] | null; traffic: (number | null)[][] | null; deploys: number[]; errors: Record<string, string> }

export type BrowserProfile = { id: string; name: string; level: 'sandbox' | 'signed-in' | 'watch'; route: string; domains: string[]; accounts: { id: string; label: string; item: string }[]; timezone: string; locale: string; extension: boolean }
export type BrowserWatch = { id: string; profile: string; url: string; every: number; contains: string; checked: number; changed: number; unseen: boolean; added: string[]; removed: string[]; error: string }
export type BrowserConnection = {
  id: string; name: string; enabled: boolean; can: { edit: boolean; open: boolean; live: boolean; watches: boolean; check: boolean; run: boolean; forget: boolean }; at: number; error: string; routes: string[]; max_sessions: number; accounts: boolean
  profiles: BrowserProfile[]
  flows?: { id: string; name: string; profile: string; steps: string[] }[]
  watches?: BrowserWatch[]
  sessions: { id: string; profile: string; started: number; used: number; waiting: string }[]
  activity: { at: number; session: string; profile: string; tool: string; host: string; ok: boolean }[]
}
export type Browser = { hub: boolean; sources: SourceState[]; connections: BrowserConnection[] }
export type KanbanNeed = { id: string; title: string; status: CardStatus; board_id: string; board: string; emoji: string; workspace: string; harness: string; machine_name: string; ended_at: number; question: string; progress: KanbanProgress }
export type KanbanNeeds = { needs: KanbanNeed[] }
export type HerdrSession = { id: string; folder: string; branch: string; state: string; kind: string; turn: number; since: number; files: { path: string; add: number; del: number; new?: boolean }[]; more: number; no_diff: boolean }
export type HerdrMachine = { machine: string; name: string; online: boolean; at: number; herdr: 'ok' | 'absent'; sessions: HerdrSession[] }
