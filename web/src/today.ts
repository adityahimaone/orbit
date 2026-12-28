// What the Today page gets from the Worker. Shared by both, so neither can drift.
export type Kind = 'attention' | 'mail' | 'card' | 'pr' | 'approval'
export type Phase = 'morning' | 'day' | 'evening'
/** Why an item sits where it does. Each is a short sentence in the page's words. */
export type Reason =
  | 'pinned' | 'broken' | 'warning' | 'overdue' | 'due_today' | 'due_soon' | 'agent_waiting' | 'review' | 'in_progress'
  | 'priority' | 'urgent_mail' | 'important_mail' | 'pull_request' | 'waiting_long' | 'lowered' | 'raised' | 'jev'
export type Effect = 'hide' | 'lower' | 'raise'
export type Action = 'done' | 'tomorrow' | 'later' | 'pin' | 'unpin'

export type Item = {
  key: string
  kind: Kind
  module: string
  /** Attention items have a code and values, the rest have their own words. */
  code?: string
  params?: Record<string, string | number>
  title?: string
  /** A sender, a board or a repository. */
  context?: string
  href: string
  score: number
  reasons: Reason[]
  minutes: number
  /** The minutes are what such things really took, by the timer. */
  measured?: boolean
  severity?: 'danger' | 'warn'
  pinned: boolean
  /** Arrived after the plan was accepted. */
  fresh: boolean
  canDone: boolean
  canCard: boolean
}

export type Block = { from: number; to: number } & ({ key: string; part?: boolean } | { event: string })
export type CalendarState = 'live' | 'stale' | 'error' | 'none'
export type Plan = { blocks: Block[]; overflow: string[]; free: number; need: number; accepted: boolean }
export type Change = { code: string; params: Record<string, string | number>; module: string; at: number; state: 'opened' | 'resolved' | 'recovered'; minutes?: number }
export type Done = { key: string; kind: Kind; at: number; code?: string; params?: Record<string, string | number>; title?: string }
export type Rule = { id: number; pattern: string; effect: Effect; kind: Kind; code?: string; params?: Record<string, string | number>; label: string }
export type Suggestion = { pattern: string; effect: Effect; kind: Kind; code?: string; params?: Record<string, string | number>; label: string; days: number }

export type CalendarAccount = {
  id: string
  name: string
  state: Exclude<CalendarState, 'none'>
  ok_at: number
  error: string
  missing: boolean
  /** Colour slot 0..5 so each account has its own distinct stripe and badge colour. */
  color: number
  read: { from: number; to: number }
}

export type Meeting = {
  from: number
  to: number
  title: string
  allDay: boolean
  free?: boolean
  where?: string
  join?: string
  link?: string
  account?: string
  accountName?: string
  color?: number
}

export type Due = { kind: 'card' | 'renewal'; day: string; title: string; context: string; href: string }
/** `read` is the stretch of days the calendar was asked for. Outside it, an empty day says nothing. */
export type Calendar = {
  now: number
  day: string
  from: string
  days: number
  events: Meeting[]
  due: Due[]
  read: { from: number; to: number }
  hours: [number, number]
  calendar: Today['calendar']
  calendars: CalendarAccount[]
  free: { id: string; name: string }[]
}

export type Today = {
  now: number
  day: string
  phase: Phase
  items: Item[]
  plan: Plan
  /** The working day, in hours. */
  hours: [number, number]
  events: Meeting[]
  /** Aggregate calendar state across all connected accounts. */
  calendar: { state: CalendarState; ok_at: number; id: string; name: string; error: string; missing: boolean }
  /** Connected calendar accounts combined into the unified calendar. */
  calendars: CalendarAccount[]
  /** Calendars of the hub that can be added. */
  free: { id: string; name: string }[]
  problems: ('calendar' | 'mail' | 'github')[]
  done: Done[]
  since: { at: number; changes: Change[] }
  rules: Rule[]
  suggestions: Suggestion[]
  /** `close`: the first two are nearly level, so a second opinion is worth something. */
  jev: { on: boolean; close: boolean; answer: { key: string; confidence: number; sure: boolean } | null }
  boards: { id: string; name: string }[]
}
