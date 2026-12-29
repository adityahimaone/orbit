// What a company can have plugged in. The page and the Worker both read this list, so a new
// plugin starts with one entry here, then its view in parts/Office.tsx and its reader in
// internal/office.
export const plugins = {
  taiga: { name: 'Taiga', sections: ['story', 'task', 'issue'] },
  gitlab: { name: 'GitLab', sections: ['review', 'mr', 'todo', 'event'] },
} as const

export type PluginId = keyof typeof plugins
export type Section = (typeof plugins)[PluginId]['sections'][number]
export const pluginIds = Object.keys(plugins) as PluginId[]
export const isPlugin = (v: unknown): v is PluginId => typeof v === 'string' && Object.hasOwn(plugins, v)

/** One line of a plugin. `title` and `lead`, the start of its description, are only there while the owner allows content. */
export type Item = { section: Section; ref: string; title?: string; lead?: string; status?: string; project?: string; due?: string; at?: number; url?: string }

/** How the connector reaches a tool. `no_setup`: it runs, but has no sign-in for this one. */
export const steps = ['ready', 'no_vpn', 'unreachable', 'no_setup'] as const
export type Step = (typeof steps)[number] | ''

/** `waiting`: nothing has arrived yet. `stale`: the last report is older than two hours. */
export type PluginState = 'waiting' | 'live' | 'stale'
export type OfficePlugin = { kind: PluginId; link: string; state: PluginState; ok_at: number; tried_at: number; error: string; more: boolean; counts: Partial<Record<Section, number>>; step: Step; content_at: number; content: Content }
export type Company = { id: number; slug: string; name: string; note: string; seen_at: number; paired_at: number | null; plugins: OfficePlugin[] }
export type Companies = { companies: (Company & { next: Next[] })[] }
export type CompanyDetail = { company: Company; items: Partial<Record<PluginId, Item[]>> }

export const STALE_AFTER = 2 * 3600
/** The connector says hello every minute. Without it for this long, its computer is asleep or it does not run. */
export const AWAY_AFTER = 600

/**
 * Why words are there or not. `off`: not allowed. `pending`: allowed, and the next read brings them.
 * `old`: allowed, but the connector is from before this switch and can not know. `on`: they are sent.
 */
export type Content = 'off' | 'pending' | 'old' | 'on'
export const contentOf = (p: { content_at: number; content_sent: number; ok_at: number | null }, seen_at: number): Content =>
  (!p.content_at ? 'off' : p.content_sent ? 'on' : p.ok_at && !seen_at ? 'old' : 'pending')

/** What keeps new items away, most useful first. `reading`: nothing does, the first ones are on their way. Null: all is well. */
export type Trouble = 'new' | 'no_setup' | 'away' | 'no_vpn' | 'unreachable' | 'reading'
export function troubleOf(p: Pick<OfficePlugin, 'state' | 'step' | 'error'>, seen_at: number, now: number): Trouble | null {
  if (!seen_at) return p.state === 'waiting' ? 'new' : null
  if (p.step === 'no_setup') return 'no_setup'
  // Fresh enough: a closed laptop or a VPN that is off for an hour is nothing to act on.
  if (p.state === 'live') return null
  if (now - seen_at > AWAY_AFTER) return 'away'
  if (p.step === 'no_vpn' || p.step === 'unreachable') return p.step
  return p.state === 'waiting' && !p.error ? 'reading' : null
}

/** Names an item within its plugin. */
export const keyOf = (i: Pick<Item, 'section' | 'ref' | 'project'>) => JSON.stringify([i.section, i.project ?? '', i.ref])

export type Reason = 'overdue' | 'due' | 'review' | 'todo'
export type Next = { kind: PluginId; item: Item; reason: Reason }
const ORDER: Reason[] = ['overdue', 'due', 'review', 'todo']

/** What waits for the owner across all tools: late or due within `days`, then reviews, then to-dos. `day` is today as YYYY-MM-DD. */
export function upNext(items: Partial<Record<PluginId, Item[]>>, day: string, days = 3): Next[] {
  const soon = new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10)
  const seen = new Set<string>()
  const out: Next[] = []
  for (const kind of pluginIds) {
    for (const item of items[kind] ?? []) {
      const reason = item.due && item.due < day ? 'overdue' : item.due && item.due <= soon ? 'due' : item.section === 'review' || item.section === 'todo' ? item.section : null
      if (reason) out.push({ kind, item, reason })
    }
  }
  out.sort((a, b) => ORDER.indexOf(a.reason) - ORDER.indexOf(b.reason) || (a.item.due ?? '').localeCompare(b.item.due ?? '') || (b.item.at ?? 0) - (a.item.at ?? 0))
  // GitLab also makes a to-do of a review it asks for. Sorted, the more urgent one comes first and stays.
  return out.filter(({ kind, item }) => {
    const id = JSON.stringify([kind, item.project, item.ref])
    return !seen.has(id) && !!seen.add(id)
  })
}
/** Errors a connector may report. Anything else it says is not kept. */
export const connectorErrors = ['auth_failed', 'unreachable', 'bad_answer'] as const

export const slugOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)

/** Only addresses a browser opens as a page, without a password in them. */
export function webLink(v: string): string | null {
  try {
    const u = new URL(v)
    return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password && v.length <= 500 ? u.href : null
  } catch {
    return null
  }
}
