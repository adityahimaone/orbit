// Stands in for the Rust side when `pnpm dev` is open in a browser. Everything here is made up.
// ?state=offline|stopped|paused|desk_off|hidden|empty|starting and ?lang=id, ?theme=light, ?os=windows.
import type { About, Refused, Settings, Snapshot, View, Waiting } from './types'

const q = new URLSearchParams(location.search)
const state = q.get('state') ?? ''
const now = Math.floor(Date.now() / 1000)
const midnight = new Date().setHours(0, 0, 0, 0) / 1000
const at = (h: number) => midnight + h * 3600
const hour = (now - midnight) / 3600

const settings: Settings = { lang: q.get('lang') === 'id' ? 'id' : 'en', theme: q.get('theme') === 'light' ? 'light' : 'dark', hotkey: 'Ctrl+Alt+O', hide_after: 300, off: [], editor: '', terminal: '', touch_always: true, keep: true, selection: false }
const item = { context: '', href: '/today', reasons: [], minutes: 20, pinned: false, canDone: false, canCard: true }

const snapshot: Snapshot = {
  now, access: 'write', origin: 'https://orbit.example.com',
  today: {
    phase: 'day', hours: [9, 18], total: 21, calendar: { state: 'ok', ok_at: now }, problems: [], boards: [{ id: 'b_1', name: 'Orbit' }, { id: 'b_2', name: 'Personal' }],
    plan: { overflow: [], free: 370, need: 240, blocks: [{ from: at(hour), to: at(hour + 0.2), key: 'a' }, { from: at(hour + 0.2), to: at(hour + 0.7), event: 'Standup' }, { from: at(hour + 0.8), to: at(hour + 2.8), key: 'b' }, { from: at(hour + 4.2), to: at(hour + 5.2), event: 'Design review' }, { from: at(hour + 5.25), to: at(hour + 6), key: 'c' }] },
    events: [{ from: now + 12 * 60, to: now + 42 * 60, title: 'Standup', where: 'Google Meet', join: 'https://meet.example.com/abc' }],
    items: [
      { ...item, key: 'card:c_1', kind: 'card', title: 'Ship the Today page', reasons: ['due_today', 'priority'], minutes: 120, canCard: false },
      { ...item, key: 'attention:backup', kind: 'attention', title: 'Backup of orbit failed', reasons: ['broken'], minutes: 30 },
      { ...item, key: 'mail:1', kind: 'mail', title: '', reasons: ['urgent_mail'], minutes: 15, canDone: true },
      { ...item, key: 'card:c_2', kind: 'card', title: 'Review: fix backup retention', reasons: ['review'], canCard: false },
    ],
  },
  hub: {
    problems: 2, urgent: 2,
    needs: [{ key: 'a', module: 'apps', severity: 'danger', title: 'Social Vault is down', href: '/apps' }, { key: 'b', module: 'databases', severity: 'warn', title: 'Backup of orbit failed', href: '/databases' }],
    devices: { sources: [{ state: 'live', ok_at: now }], nodes: [{ name: 'Singapore', host: '', online: true, disk: 71 }, { name: 'Tokyo', host: '', online: true, disk: 38 }, { name: 'Germany', host: '', online: true, disk: 44 }, { name: 'MacBook', host: '', online: true, disk: null }, { name: 'Windows PC', host: '', online: false, disk: null }, { name: 'US sandbox', host: '', online: null, disk: null }] },
    apps: { up: 10, down: 1, unknown: 0, certs: [{ name: 'Notes', at: now + 6.5 * 86_400 }], sources: [{ state: 'live', ok_at: now }] },
  },
  approvals: state === 'approval' ? [{ id: 'aaaaaaaaaaaa', agent: 'Muse', tool: 'vercel/deploy_project', dangerous: true, at: now - 60, until: now + 840, href: '/tools?approval=aaaaaaaaaaaa' }] : [],
  agents: {
    reviews: 1,
    asks: [{ run: 'r_1', card: 'c_3', board: 'b_1', title: 'Clean up old branches', harness: 'codex', at: now - 180, question: 'Which branch should this target?', why: 'Both exist, and the card names neither.', options: ['main', 'develop'], recommended: 'main', multiple: false, interview: false, rest: [] }],
    active: [{ run: 'r_2', card: 'c_2', board: 'b_1', title: 'Fix backup retention', harness: 'claude', state: 'running', at: now - 720, machine: 'MacBook', here: true }],
  },
}
if (state === 'empty') { snapshot.today = { ...snapshot.today!, items: [], total: 0 }; snapshot.hub = { ...snapshot.hub, needs: [], problems: 0 }; snapshot.agents = { asks: [], active: [], reviews: 0 } }

const reach = ['', 'hidden', 'empty', 'news', 'focus', 'over', 'form', 'approval'].includes(state) ? 'live' : state
const read = !['stopped', 'paused', 'desk_off', 'starting', 'hidden'].includes(state)
let view: View = {
  reach, hidden: state === 'hidden', read_at: reach === 'offline' ? now - 3000 : now - 20, counts: { today: 21, asks: 1, problems: state === 'empty' ? 0 : 2 }, snapshot: read ? snapshot : null,
  trees: read ? [{ card: 'c_1', workspace: 'orbit', branch: 'orbit/today-page', dir: '~/Development/orbit', changed: 3 }] : [], queued: reach === 'offline' ? 1 : 0, refused: [] as Refused[],
  link: state === 'stopped' || state === 'starting' ? null : { version: '5', host: 'MacBook Pro', connected: reach === 'live', paused: reach === 'paused', since: now - 5400, problem: '', config: '', log: '', runs: [{ card: 'c_2', harness: 'claude', running: true }], origin: 'https://orbit.example.com', servers: 3, workspaces: ['orbit', 'notes', 'portfolio', 'scratch'], terminals: 2, manage: true, waiting: state === 'news' || q.get('page') === 'changes' },
  awake: state !== 'empty', sleeps: false, settings, update: state === 'news' ? { version: '0.3.0', stage: 'ready' } : null,
  focus: state === 'focus' ? { key: 'card:c_1', title: 'Ship the Today page', left: 24, worked: 36, planned: 60, running: true } : state === 'over' ? { key: 'card:c_1', title: 'Ship the Today page', left: 0, worked: 64, planned: 60, running: true } : null,
}
if (state === 'form') {
  snapshot.access = 'words'
  Object.assign(snapshot.agents!.asks[0], { interview: true, rest: [{ question: 'What should happen to branches without a card?', options: ['Keep', 'List them', 'Delete'], multiple: true }, { question: 'Anything else to know?', options: [] }] })
}
if (state === 'empty') view.counts = { today: 0, asks: 0, problems: 0 }

const about: About = {
  version: '0.2.0', os: q.get('os') === 'windows' ? 'windows' : 'macos', editors: [{ id: 'cursor', name: 'Cursor' }, { id: 'vscode', name: 'VS Code' }], terminals: [{ id: 'terminal', name: 'Terminal' }], touch: { model: true, strip: true }, autostart: true, engine: { version: '6', built: now }, installed: state !== 'setup', selection: false,
  modules: [['today', 'writes'], ['focus', 'writes'], ['hub', 'writes'], ['capture', 'writes'], ['open', 'runs'], ['awake', 'runs'], ['notify', 'reads'], ['exit', 'runs'], ['link', 'access'], ['updates', 'runs'], ['touchbar', 'private']].map(([id, scope]) => ({ id, scope, on: true }) as About['modules'][number]),
}
const before = JSON.stringify({ runs: { workspaces: [{ id: 'orbit', path: '~/Development/orbit' }] } }, null, 2)
const waiting: Waiting = { hash: 'h', at: now - 240, before, after: JSON.stringify({ runs: { workspaces: [{ id: 'orbit', path: '~/Development/orbit' }, { id: 'social-vault', path: '~/Development/social-vault', push: true }] } }, null, 2), changes: [{ part: 'workspaces', name: 'social-vault', kind: 'added', opens: true }] }
const log = ['09:31:20 run started, claude', '09:46:54 not connected: network changed', '09:46:58 retry in 4 s', '09:47:12 connected to Orbit']

const heard = new Set<(v: unknown) => void>()
export const on = (event: string, run: (p: unknown) => void) => {
  if (event === 'view') heard.add(run)
  return () => { heard.delete(run) }
}
const show = (next: Partial<View>) => { view = { ...view, ...next }; heard.forEach((f) => f(view)) }

export async function call(command: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const { op, args: a } = args as { op?: string; args?: { key?: string; action?: string } }
  switch (command) {
    case 'view': return view
    case 'about': return about
    case 'save': return show({ settings: args.settings as Settings })
    case 'unlock': return show({ hidden: false, snapshot })
    case 'sleep': return show({ awake: !args.on, sleeps: !!args.on })
    case 'exits': return { state: 'on', nodes: [{ id: '1', name: 'singapore', online: true, used: true }, { id: '2', name: 'tokyo', online: true, used: false }, { id: '3', name: 'home', online: false, used: false }] }
    case 'set_up': return { key: 'bWFkZS11cC1rZXktZm9yLXRoZS1wcmV2aWV3LW9ubHk=', url: 'https://orbit.example.com', id: true, secret: true }
    case 'focus': return show({ focus: { key: String(args.key), title: 'Ship the Today page', left: 60, worked: 0, planned: 60, running: true } })
    case 'focus_do': return show({ focus: args.what === 'done' || args.what === 'stop' ? null : { ...view.focus!, running: args.what !== 'pause', left: view.focus!.left || 10 } })
    case 'clipboard': return 'Your domain expires on 3 January. Auto renew is off.'
    case 'local': return op === 'log' ? { lines: log } : op === 'changes' ? waiting : {}
    case 'act':
      if (op === 'mark' && view.snapshot?.today) {
        const t = view.snapshot.today
        const items = a?.action === 'undo' || a?.action === 'unpin' ? snapshot.today!.items : a?.action === 'pin' ? [...t.items].sort((x, y) => Number(y.key === a.key) - Number(x.key === a.key)) : t.items.filter((i) => i.key !== a?.key)
        show({ snapshot: { ...view.snapshot, today: { ...t, items, total: t.total + items.length - t.items.length } } })
      }
      return op === 'card' ? { id: 'c_new' } : {}
    default: return undefined
  }
}
