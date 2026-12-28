// What the Rust side hands over. The part under `snapshot` is made in worker/src/desk.ts.
export type Item = {
  key: string; kind: 'attention' | 'mail' | 'card' | 'pr' | 'approval'; href: string; reasons: string[]; minutes: number
  severity?: string | null; pinned: boolean; canDone: boolean; canCard: boolean; title: string; context: string
}
export type Meeting = { from: number; to: number; title: string; where: string; join: string }
export type Block = { from: number; to: number; key?: string; event?: string }
export type Board = { id: string; name: string }
export type Source = { state: 'live' | 'stale' | 'never'; ok_at: number }
export type Ask = {
  run: string; card: string; board: string; title: string; harness: string; at: number; question: string; why: string
  options: string[]; recommended: string; multiple: boolean; more: number
}
export type Run = { run: string; card: string; board: string; title: string; harness: string; state: string; at: number; machine: string; here: boolean }
export type Need = { key: string; module: string; severity: 'danger' | 'warn'; title: string; href: string }
export type Today = {
  phase: 'morning' | 'day' | 'evening'; hours: [number, number]; total: number; plan: { blocks: Block[]; overflow: string[]; free: number; need: number }
  calendar: { state: string; ok_at: number }; problems: string[]; items: Item[]; events: Meeting[]; boards: Board[]
}
export type Hub = {
  needs: Need[]; problems: number; urgent: number
  devices: { nodes: { name: string; host: string; online: boolean | null; disk: number | null }[]; sources: Source[] } | null
  apps: { up: number; down: number; unknown: number; certs: { name: string; at: number }[]; sources: Source[] } | null
}
export type Snapshot = { now: number; access: 'read' | 'write'; origin: string; today: Today | null; hub: Hub; agents: { asks: Ask[]; active: Run[]; reviews: number } | null }
export type Tree = { card: string; workspace: string; branch: string; dir: string; changed: number }
export type Settings = {
  lang: 'en' | 'id'; theme: 'system' | 'dark' | 'light'; hotkey: string; hide_after: number; off: string[]; editor: string; terminal: string; touch_always: boolean
}
export type LinkState = {
  version: string; host: string; connected: boolean; paused: boolean; since: number; problem: string; config: string; log: string
  runs: { card: string; harness: string; running: boolean }[]; origin: string; servers: number; workspaces: string[]; terminals: number; manage: boolean; waiting: boolean
}
export type Refused = { id: number; op: string; args: Record<string, unknown>; code: string }
/** `reach` is one of the first five words, or the code with which Orbit refused. */
export type View = {
  reach: 'starting' | 'live' | 'offline' | 'paused' | 'stopped' | (string & {}); hidden: boolean; read_at: number
  counts: { today: number; asks: number; problems: number }; snapshot: Snapshot | null; trees: Tree[]
  queued: number; refused: Refused[]; link: LinkState | null; awake: boolean; sleeps: boolean; settings: Settings
}
export type Program = { id: string; name: string }
export type About = {
  version: string; os: 'macos' | 'windows' | 'linux'; editors: Program[]; terminals: Program[]; touch: { model: boolean; strip: boolean }
  modules: { id: string; scope: Scope; on: boolean }[]; autostart: boolean
}
export type Scope = 'reads' | 'writes' | 'runs' | 'access' | 'private'
export type Waiting = {
  hash: string; at: number; before: string; after: string; problem?: string
  changes: { part: string; name?: string; kind: 'added' | 'removed' | 'changed'; fields?: string[]; opens?: boolean }[] | null
}
