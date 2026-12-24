// Settings are definitions in code plus the values the owner changed. A module lists its own
// definitions, and the page, the checks, the reset and the audit entry all follow from them.
//   Add:    write the definition, its words in web/src/i18n/settings.*.ts, and its key in settings.test.ts.
//   Remove: delete the definition. Its stored value is ignored at once and deleted after 30 days.
//   Rename: put the old key in `was`.
import { HttpError } from './util.ts'

export type Value = string | number | boolean

export type Setting<T extends Value = Value> = {
  /** `group.page.name`: the first two parts are the page it is shown on. Never reuse the key of a removed setting. */
  key: string
  options: readonly T[]
  default: T
  /** How the browser writes a number. */
  unit?: 'duration'
  /** Which end of `options` is safest. A step away from it needs a recent passkey login. */
  safer?: 'first' | 'last'
  was?: readonly string[]
}

export const choice = <const T extends Value>(key: string, def: { options: readonly T[]; default: NoInfer<T>; unit?: 'duration'; safer?: 'first' | 'last'; was?: readonly string[] }): Setting<T> => ({ key, ...def })

export type Change = { def: Setting; from: Value; to: Value }

/** The module a setting belongs to, if any: `modules.<id>.name`. */
export const owner = (key: string) => (key.startsWith('modules.') ? key.split('.')[1] : undefined)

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
    const value = def.options.find((o) => JSON.stringify(o) === raw)
    return value === undefined ? { value: def.default, ignored: true } : { value, ignored: false }
  }

  async get<T extends Value>(def: Setting<T>): Promise<T> {
    return (await this.look(def)).value
  }

  async list(off: Set<string>) {
    const shown = this.defs.filter((d) => !off.has(owner(d.key) ?? ''))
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
      if (!def.options.includes(to as Value)) throw new HttpError(400, 'bad_setting')
      return { def, from: await this.get(def), to: to as Value }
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
      ...(to === def.default ? [] : [this.db.prepare('INSERT INTO settings (key, value) VALUES (?,?)').bind(def.key, JSON.stringify(to))]),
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
