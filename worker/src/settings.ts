// Settings are definitions in code plus the values the owner changed. A module lists its own
// definitions, and the page, the checks, the reset and the audit entry all follow from them.
//   Add:    write the definition, its words in web/src/i18n/settings.*.ts, and its key in settings.test.ts.
//   Remove: delete the definition. Its stored value is ignored at once and deleted after 30 days.
//   Rename: put the old key in `was`.
// Two kinds: `choice` picks one of fixed values, `names` is a list of names that a page of its own fills.
import { HttpError } from './util.ts'

export type Names = readonly string[]
export type Value = string | number | boolean | Names
export type Unit = 'duration' | 'days' | 'hour' | 'percent' | 'ms' | 'count' | 'mb'

export type Setting<T extends Value = Value> = {
  /** `group.page.name`: the first two parts are the page it is shown on. Never reuse the key of a removed setting. */
  key: string
  /** Empty for a list of names. */
  options: readonly T[]
  default: T
  /** The longest list of names that is accepted. */
  max?: number
  /** Hidden while this module is off. Settings under `modules.<id>` do not need it. */
  module?: string
  /** How the browser writes a number. */
  unit?: Unit
  /** Which end of `options` is safest. A step away from it needs a recent passkey login. */
  safer?: 'first' | 'last'
  was?: readonly string[]
}

export const choice = <const T extends string | number | boolean>(key: string, def: { options: readonly T[]; default: NoInfer<T>; unit?: Unit; safer?: 'first' | 'last'; module?: string; was?: readonly string[] }): Setting<T> => ({ key, ...def })
export const names = (key: string, max: number): Setting<Names> => ({ key, options: [], default: [], max })

export type Change = { def: Setting; from: Value; to: Value }

/** The module a setting belongs to, if any. */
export const owner = ({ key, module }: Setting) => module ?? (key.startsWith('modules.') ? key.split('.')[1] : undefined)

const same = (a: Value, b: Value) => JSON.stringify(a) === JSON.stringify(b)

/** The value as it is stored, or undefined when it does not fit the definition. */
function fit<T extends Value>(def: Setting<T>, v: unknown): T | undefined {
  if (def.max === undefined) return def.options.find((o) => o === v)
  if (!Array.isArray(v) || v.length > def.max || !v.every((n) => typeof n === 'string' && /^[\w./@-]{1,140}$/.test(n))) return undefined
  return [...new Set(v as string[])].sort() as Names as T
}

const read = (raw: string): unknown => { try { return JSON.parse(raw) } catch { return undefined } }

/** For the audit log. A list says what was added and removed. */
export function describe({ def, from, to }: Change) {
  if (!Array.isArray(from) || !Array.isArray(to)) return `${def.key}: ${from} > ${to}`
  const parts = [...to.filter((n) => !from.includes(n)).map((n) => `+${n}`), ...from.filter((n) => !to.includes(n)).map((n) => `-${n}`)]
  return `${def.key}: ${parts.join(' ')}`.slice(0, 300)
}
export const moved = ({ from, to }: Change) => !same(from, to)

const KEEP_UNUSED = 30 * 86400

export class Settings {
  private loaded?: Promise<Map<string, string>>
  constructor(private db: D1Database, readonly defs: readonly Setting[]) {}

  /** One read per request, however many settings it needs. */
  private rows() {
    return (this.loaded ??= this.db.prepare('SELECT key, value FROM settings').all<{ key: string; value: string }>()
      .then(({ results }) => new Map(results.map((r) => [r.key, r.value]))))
  }

  /** `ignored`: a value is stored, but it is no longer one of the options. */
  private async look<T extends Value>(def: Setting<T>): Promise<{ value: T; ignored: boolean }> {
    const rows = await this.rows()
    const raw = [def.key, ...(def.was ?? [])].map((k) => rows.get(k)).find((v) => v !== undefined)
    if (raw === undefined) return { value: def.default, ignored: false }
    const value = fit(def, read(raw))
    return value === undefined ? { value: def.default, ignored: true } : { value, ignored: false }
  }

  async get<T extends Value>(def: Setting<T>): Promise<T> {
    return (await this.look(def)).value
  }

  async list(off: Set<string>) {
    const shown = this.defs.filter((d) => !off.has(owner(d) ?? ''))
    return Promise.all(shown.map(async ({ was: _, ...d }) => ({ ...d, ...(await this.look(d)) })))
  }

  private def(key: string) {
    const def = this.defs.find((d) => d.key === key)
    if (!def) throw new HttpError(404, 'unknown_setting')
    return def
  }

  /** Checks every change before any of them is saved. */
  async plan(changes: unknown): Promise<Change[]> {
    if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw new HttpError(400, 'bad_request')
    return Promise.all(Object.entries(changes).map(async ([key, to]) => {
      const def = this.def(key)
      const value = fit(def, to)
      if (value === undefined) throw new HttpError(400, 'bad_setting')
      return { def, from: await this.get(def), to: value }
    }))
  }

  async planReset(key: string): Promise<Change[]> {
    const def = this.def(key)
    return [{ def, from: await this.get(def), to: def.default }]
  }

  /** The default is not stored, so a later change of the default reaches everyone who never chose. */
  async save(changes: Change[]) {
    if (!changes.length) return
    await this.db.batch(changes.flatMap(({ def, to }) => [
      this.db.prepare('DELETE FROM settings WHERE key IN (SELECT value FROM json_each(?))').bind(JSON.stringify([def.key, ...(def.was ?? [])])),
      ...(same(to, def.default) ? [] : [this.db.prepare('INSERT INTO settings (key, value) VALUES (?,?)').bind(def.key, JSON.stringify(to))]),
    ]))
    this.loaded = undefined
  }

  /** Marks values without a definition, and drops them after 30 days. A definition that returns gets its value back. */
  sweep(now: number) {
    const known = JSON.stringify(this.defs.flatMap((d) => [d.key, ...(d.was ?? [])]))
    return [
      this.db.prepare(`UPDATE settings SET unused_at = CASE WHEN key IN (SELECT value FROM json_each(?1)) THEN NULL ELSE ?2 END
        WHERE (unused_at IS NULL) <> (key IN (SELECT value FROM json_each(?1)))`).bind(known, now),
      this.db.prepare('DELETE FROM settings WHERE unused_at < ?').bind(now - KEEP_UNUSED),
    ]
  }
}

export const loosens = ({ def, from, to }: Change) => {
  if (!def.safer) return false
  const step = def.options.indexOf(to) - def.options.indexOf(from)
  return def.safer === 'first' ? step > 0 : step < 0
}
