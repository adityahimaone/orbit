export type Rule = { when: 'agent' | 'battery' | 'hot' | 'disk' | 'meeting'; then: 'quiet' | 'balanced' | 'cool' | 'awake' | 'hush' | 'tell'; on: boolean }
// What the Rust side hands over. The part under `snapshot` is made in worker/src/desk.ts.
export type Item = {
  key: string; kind: 'attention' | 'mail' | 'card' | 'pr' | 'approval'; href: string; reasons: string[]; minutes: number; measured?: boolean
  severity?: string | null; pinned: boolean; canDone: boolean; canCard: boolean; title: string; context: string
}
export type Meeting = { from: number; to: number; title: string; where: string; join: string }
export type Block = { from: number; to: number; key?: string; event?: string }
export type Board = { id: string; name: string }
export type Source = { state: 'live' | 'stale' | 'never'; ok_at: number }
export type Asked = { question: string; why?: string; options: string[]; recommended?: string; multiple?: boolean }
export type Ask = Asked & {
  run: string; card: string; board: string; title: string; harness: string; at: number
  /** The questions after the first, and whether the agent goes on asking until it is told that it is enough. */
  rest: Asked[]; interview: boolean
}
export type Run = { run: string; card: string; board: string; title: string; harness: string; state: string; at: number; machine: string; here: boolean }
/** A call of an agent that waits for a yes. Its arguments are shown in Orbit only. */
export type Approval = { id: string; agent: string; tool: string; dangerous: boolean; at: number; until: number; href: string }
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
export type Snapshot = { now: number; access: 'read' | 'write' | 'words'; origin: string; today: Today | null; hub: Hub; agents: { asks: Ask[]; active: Run[]; reviews: number } | null; approvals?: Approval[] }
export type Tree = { card: string; workspace: string; branch: string; dir: string; changed: number }
export type AutoRam = { on: boolean; apps: string[]; level: 'warning' | 'critical'; after_minutes: number; cooldown_minutes: number; per_day: number; from: number; to: number }
export type Settings = {
  lang: 'en' | 'id'; theme: 'system' | 'dark' | 'light'; hotkey: string; command_key: string; rules: Rule[]; hidden_tiles: string[]; hide_after: number; off: string[]; editor: string; terminal: string; touch_always: boolean; keep: boolean; selection: boolean
  bar: BarItem[]; bar_style: BarStyle; bar_auto: boolean; bar_icon: boolean; bar_needs: boolean; bar_meeting: boolean; notify: NotifySettings; bar_every: number; fan: FanSettings; doubles_in: string[]; tabs: PopTab[]; keep_ready: boolean; ram: AutoRam; lid: boolean; lid_battery: boolean; lid_ready: boolean
}
export type BarStyle = 'text' | 'compact' | 'graph' | 'stacked'
/** What the status bar draws: one line, or two above each other. */
export type Readout = { line: string } | { two: [string, string] } | null
export type Looks = { looks: Record<BarStyle, Readout>; width: number | null }
export type NoteKind = 'meeting' | 'approval' | 'ask' | 'run' | 'alert' | 'renewal' | 'focus' | 'computer' | 'app'
export type NotifySettings = { delivery: 'cards' | 'system'; off: NoteKind[]; meeting_lead: number; quiet: { on: boolean; from: number; to: number; meetings_through: boolean }; names: boolean; sound: boolean }
/** `uses`: whether cards can be used now, and if not, why. */
export type NotesAbout = {
  uses: 'cards' | 'focus' | 'unknown' | 'none'; quiet: boolean
  /** What the system says, when it last took one, and what it said when it did not. */
  permission: 'granted' | 'denied' | 'app_off' | 'user_off' | 'policy_off' | 'no_bundle' | 'unknown'; told_at: number; error: string
}
/** One line of the list of notifications. `link`: a click opens a meeting or a page. */
export type Noted = { id: string; kind: NoteKind; title: string; body: string; at: number; read: boolean; missed: boolean; link: boolean }
export type Timing = { n: number; p50: number | null; p95: number | null; late: number }
/** `stay`: seconds until it leaves by itself. Null: at `until`. */
export type Card = { id: number; kind: NoteKind; title: string; body: string; at: number | null; until: number | null; stay: number | null; keys: { label: string; tone: 'primary' | 'plain' | 'danger' }[]; hidden?: boolean }
export type Deck = { cards: Card[]; more: number; hidden: boolean }
/** Where the icon in the status bar is, seen from the window of the cards. */
export type From = { x: number; width: number }
export type BarItem = 'cpu' | 'ram' | 'net' | 'temp' | 'fan' | 'disk' | 'power'
export type PopTab = 'mac' | 'today' | 'hub'
export type FanMode = 'auto' | 'manual' | 'burst' | 'quiet' | 'balanced' | 'cool' | 'custom'
export type FanSettings = { mode: FanMode; rpm: number; custom: [number, number][]; burst_minutes: number; agent: FanMode | null; battery: FanMode | null }
export type LinkState = {
  version: string; built?: number; host: string; connected: boolean; paused: boolean; since: number; problem: string; broken?: string; config: string; log: string
  runs: { card: string; harness: string; running: boolean }[]; origin: string; servers: number; workspaces: string[]; terminals: number; manage: boolean; waiting: boolean
}
export type Focus = { key: string; title: string; left: number; worked: number; planned: number; running: boolean }
export type Update = { version: string; stage: 'ready' | 'busy' | 'failed' }
export type Exits = { state: 'none' | 'off' | 'on'; nodes: { id: string; name: string; online: boolean; used: boolean }[] }
/** What orbit-link has already. The secret itself never comes here. */
export type SetUp = { key: string; url: string; id: boolean; secret: boolean }
/** Another computer of the owner in the tailnet. */
export type Near = { id: string; name: string; os: 'windows' | 'macos' }
export type Refused = { id: number; op: string; args: Record<string, unknown>; code: string }
/** `reach` is one of the first five words, or the code with which Orbit refused. */
export type View = {
  reach: 'starting' | 'live' | 'offline' | 'paused' | 'stopped' | (string & {}); hidden: boolean; read_at: number
  counts: { today: number; asks: number; problems: number }; snapshot: Snapshot | null; trees: Tree[]
  queued: number; refused: Refused[]; link: LinkState | null; stuck: string; awake: boolean; sleeps: boolean; settings: Settings; focus: Focus | null; update: Update | null; paused_until: number; inbox: Noted[]
}
export type Program = { id: string; name: string }
export type About = {
  version: string; os: 'macos' | 'windows' | 'linux'; editors: Program[]; terminals: Program[]; touch: { model: boolean; strip: boolean }
  modules: { id: string; scope: Scope; on: boolean }[]; autostart: boolean
  /** The orbit-link that came with the app, whether one is set up here, and whether selected text may be read. */
  engine: { version: string; built: number } | null; installed: boolean; selection: boolean
}
export type Scope = 'reads' | 'writes' | 'runs' | 'access' | 'private' | 'deletes' | 'root'
export type Waiting = {
  hash: string; at: number; before: string; after: string; problem?: string
  changes: { part: string; name?: string; kind: 'added' | 'removed' | 'changed'; fields?: string[]; opens?: boolean }[] | null
}
