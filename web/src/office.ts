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

/** One line of a plugin. `title` is left out when the connector was told not to send titles. */
export type Item = { section: Section; ref: string; title?: string; status?: string; project?: string; due?: string; at?: number; url?: string }

/** `waiting`: nothing has arrived yet. `stale`: the last report is older than two hours. */
export type PluginState = 'waiting' | 'live' | 'stale'
export type OfficePlugin = { kind: PluginId; link: string; state: PluginState; ok_at: number; tried_at: number; error: string; more: boolean; counts: Partial<Record<Section, number>> }
export type Company = { id: number; slug: string; name: string; note: string; plugins: OfficePlugin[] }
export type Companies = { companies: Company[] }
export type CompanyDetail = { company: Company; items: Partial<Record<PluginId, Item[]>> }

export const STALE_AFTER = 2 * 3600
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
