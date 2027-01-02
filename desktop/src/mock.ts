// Stands in for the Rust side when `pnpm dev` is open in a browser. Everything here is made up.
// ?state=offline|stopped|broken|paused|desk_off|hidden|empty|starting and ?lang=id, ?theme=light, ?os=windows.
import type { About, Card, Deck, Readout, Refused, Settings, Snapshot, View, Waiting } from './types'

const q = new URLSearchParams(location.search)
const state = q.get('state') ?? ''
const now = Math.floor(Date.now() / 1000)
const midnight = new Date().setHours(0, 0, 0, 0) / 1000
const at = (h: number) => midnight + h * 3600
const hour = (now - midnight) / 3600

const settings: Settings = { lang: q.get('lang') === 'id' ? 'id' : 'en', theme: q.get('theme') === 'light' ? 'light' : 'dark', hotkey: 'Ctrl+Alt+O', command_key: 'Ctrl+Alt+K', hidden_tiles: (q.get('hide') ?? '').split(',').filter(Boolean), rules: [{ when: 'agent', then: 'cool', on: true }, { when: 'meeting', then: 'hush', on: false }], hide_after: 300, off: [], editor: '', terminal: '', touch_always: true, keep: true, selection: false, bar: (q.get('bar') ?? 'ram,cpu').split(',').filter(Boolean) as Settings['bar'], bar_style: (q.get('style') ?? 'stacked') as Settings['bar_style'], bar_needs: true, bar_meeting: true, notify: { delivery: 'cards', off: [], meeting_lead: 10, quiet: { on: true, from: 22, to: 7, meetings_through: true }, names: true, sound: false }, bar_auto: false, bar_icon: false, bar_every: 2, fan: { mode: (q.get('mode') ?? 'auto') as Settings['fan']['mode'], rpm: 3000, custom: [[50, 0], [65, 0.35], [75, 0.65], [85, 1]], burst_minutes: 10, agent: null, battery: null }, doubles_in: ['Downloads'], tabs: ['mac', 'today', 'hub'], keep_ready: true, lid: false, lid_battery: false, lid_ready: false, ram: { on: false, apps: ['Google Chrome'], level: 'warning', after_minutes: 2, cooldown_minutes: 30, per_day: 3, from: 9, to: 22 } }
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

const reach = ['', 'hidden', 'empty', 'news', 'focus', 'over', 'form', 'approval'].includes(state) ? 'live' : state === 'broken' ? 'offline' : state
const read = !['stopped', 'paused', 'desk_off', 'starting', 'hidden', 'broken'].includes(state)
let view: View = {
  reach, hidden: state === 'hidden', read_at: reach === 'offline' ? now - 3000 : now - 20, counts: { today: 21, asks: 1, problems: state === 'empty' ? 0 : 2 }, snapshot: read ? snapshot : null,
  trees: read ? [{ card: 'c_1', workspace: 'orbit', branch: 'orbit/today-page', dir: '~/Development/orbit', changed: 3 }] : [], queued: reach === 'offline' ? 1 : 0, refused: [] as Refused[],
  link: state === 'stopped' || state === 'starting' ? null : { version: '5', host: 'MacBook Pro', connected: reach === 'live', paused: reach === 'paused', since: now - 5400, problem: state === 'broken' ? 'ORBIT_URL is not a URL' : '', broken: state === 'broken' ? 'bad_address' : '', config: '', log: '', runs: [{ card: 'c_2', harness: 'claude', running: true }], origin: 'https://orbit.example.com', servers: 3, workspaces: ['orbit', 'notes', 'portfolio', 'scratch'], terminals: 2, manage: true, waiting: state === 'news' || q.get('page') === 'changes' },
  paused_until: 0, inbox: [{ id: 'meeting:1', kind: 'meeting' as const, title: 'Design review', body: '10:00 – 10:30, Google Meet', at: now - 600, read: false, missed: true, link: true }, { id: 'ended:1', kind: 'run' as const, title: 'Codex finished', body: '', at: now - 3600, read: true, missed: false, link: true }],
  stuck: state === 'stopped' ? 'silent' : '', awake: state !== 'empty', sleeps: false, settings, update: state === 'news' ? { version: '0.3.0', stage: 'ready' } : null,
  focus: state === 'focus' ? { key: 'card:c_1', title: 'Ship the Today page', left: 24, worked: 36, planned: 60, running: true } : state === 'over' ? { key: 'card:c_1', title: 'Ship the Today page', left: 0, worked: 64, planned: 60, running: true } : null,
}
if (state === 'form') {
  snapshot.access = 'words'
  Object.assign(snapshot.agents!.asks[0], { interview: true, rest: [{ question: 'What should happen to branches without a card?', options: ['Keep', 'List them', 'Delete'], multiple: true }, { question: 'Anything else to know?', options: [] }] })
}
if (state === 'empty') view.counts = { today: 0, asks: 0, problems: 0 }

const win = q.get('os') === 'windows'
const about: About = {
  version: '0.2.0', os: q.get('os') === 'windows' ? 'windows' : 'macos', editors: [{ id: 'cursor', name: 'Cursor' }, { id: 'vscode', name: 'VS Code' }], terminals: [{ id: 'terminal', name: 'Terminal' }], touch: { model: true, strip: true }, autostart: true, engine: { version: '6', built: now }, installed: state !== 'setup', selection: false,
  modules: [['today', 'writes'], ['focus', 'writes'], ['hub', 'writes'], ['capture', 'writes'], ['open', 'runs'], ['awake', 'runs'], ['notify', 'reads'], ['exit', 'runs'], ['link', 'access'], ['updates', 'runs'], ['touchbar', 'private'], ['monitor', 'reads'], ['care', 'deletes'], ['fans', 'root'], ['dev', 'runs'], ['rules', 'runs']].map(([id, scope]) => ({ id, scope, on: true }) as About['modules'][number]),
}
const before = JSON.stringify({ runs: { workspaces: [{ id: 'orbit', path: '~/Development/orbit' }] } }, null, 2)
const waiting: Waiting = { hash: 'h', at: now - 240, before, after: JSON.stringify({ runs: { workspaces: [{ id: 'orbit', path: '~/Development/orbit' }, { id: 'social-vault', path: '~/Development/social-vault', push: true }] } }, null, 2), changes: [{ part: 'workspaces', name: 'social-vault', kind: 'added', opens: true }] }
const log = ['09:31:20 run started, claude', '09:46:54 not connected: network changed', '09:46:58 retry in 4 s', '09:47:12 connected to Orbit']

// The computer itself, also made up.
const G = 1_000_000_000
const point = (i: number) => ({ at: now - (120 - i) * 60, cpu: 30 + 22 * Math.sin(i / 7) + (i % 5) * 3, mem: 74 + 6 * Math.sin(i / 19), temp: 54, down: 5000, up: 11000 })
const mac = {
  now: {
    at: now, cpu: { total: 34, cores: [52, 61, 44, 39, 22, 18, 12, 9], efficiency: 4, load: 3.1 }, mem: { total: 8 * G, used: 6.61 * G, wired: 1.8 * G, compressed: 2.2 * G, swap_used: 1.4 * G, pressure: 'normal' },
    net: { up: 11_000, down: 5_000, interface: 'en0', sent: 180_000_000, received: 2.4 * G }, disk: { total: 245.11 * G, free: 27.12 * G, read: 1_200_000, write: 300_000 },
    battery: { percent: 82, charging: false, plugged: false, cycles: 214, health: 91, temp: 31, watts: -8.4, minutes_left: 312 }, cpu_temp: 54, gpu_temp: 48, gpu: 7,
    fans: q.get('fan') === 'none' ? [] : [{ rpm: 0, min: 1200, max: 6200, target: 0, forced: false }], uptime: 90_000,
  },
  recent: Array.from({ length: 60 }, (_, i) => point(i)), day: Array.from({ length: 120 }, (_, i) => point(i)),
  memory: [['Google Chrome', 2.1 * G, 24], ['Cursor', 1.2 * G, 11], ['Claude', 0.7 * G, 41], ['Orbit', 0.07 * G, 1]].map(([name, memory, cpu], i) => ({ pid: i + 1, name, app: name, memory, cpu })),
  busy: [['Claude', 0.7 * G, 41], ['Google Chrome', 2.1 * G, 24]].map(([name, memory, cpu], i) => ({ pid: i + 11, name, app: name, memory, cpu })),
  helper: { installed: q.get('helper') === 'on', running: q.get('helper') === 'on', old: false, bundled: true, sum: '9f2c1a7e4b0d9f2c1a7e4b0d9f2c1a7e4b0d9f2c1a7e4b0d9f2c1a7e4b0d1234', gave: null }, sensors: 18,
}
const home = '/Users/someone'
const found = (id: number, rule: string, group: string, name: string, size: number, more: object = {}) => ({ id, rule, group, risk: group === 'developer' ? 'check' : 'safe', action: 'delete', name, path: `${home}/Library/Caches/${name}`, size, ticked: group !== 'developer', busy: null, ...more })
const scan = { closed: [`${home}/.Trash`], found: [found(0, 'node_modules', 'developer', 'Development/old-site', 2.4 * G), found(1, 'derived_data', 'developer', 'App-abc', 1.9 * G, { ticked: true }), found(2, 'homebrew', 'developer', 'Homebrew', 1.1 * G, { ticked: true }), found(3, 'caches', 'system', 'com.spotify.client', 0.9 * G), found(4, 'chrome', 'browser', 'Chrome', 0.8 * G, { busy: 'Google Chrome', ticked: false }), found(5, 'logs', 'system', 'OldApp', 0.12 * G)] }
const file = (path: string, size: number) => ({ path: `${home}/${path}`, size, changed: now - 90_000, read: now - 86_400 * 40, kind: 'video' })

const heard = new Set<(v: unknown) => void>()
const others = new Map<string, Set<(v: unknown) => void>>()
const tellAll = (event: string, v: unknown) => others.get(event)?.forEach((f) => f(v))
export const on = (event: string, run: (p: unknown) => void) => {
  if (event !== 'view' && !others.has(event)) others.set(event, new Set())
  const set = event === 'view' ? heard : others.get(event)!
  set.add(run)
  return () => { set.delete(run) }
}
const own = { cpu: ['CPU', '34%'], ram: ['RAM', '83%'], net: ['↑', '11K'], temp: ['TMP', '54°'], fan: ['FAN', '2.4k'], disk: ['SSD', '27G'], power: ['PWR', '8W'] } as const
const letter = { cpu: 'C', ram: 'R', net: 'N', temp: 'T', fan: 'F', disk: 'D', power: 'P' } as const
function looks() {
  const b = view.settings.bar, two = b.slice(0, 2).map((i) => `${letter[i]} ${own[i][1].padStart(4)}`)
  const line = (f: (i: keyof typeof own) => string): Readout => (b.length ? { line: b.map(f).join('  ') } : null)
  const column = (at: 0 | 1) => b.map((i) => own[i][at].padEnd(4)).join(' ')
  return { text: line((i) => `${own[i][0]} ${own[i][1]}`), compact: b.length ? { two: [column(0), column(1)] as [string, string] } : null, graph: line((i) => `${own[i][0]} ▂▃▅▃▆ ${own[i][1]}`), stacked: two.length > 1 ? { two: two as [string, string] } : two.length ? { line: two[0] } : null }
}
/** The cards that ?cards= names, and what a press does to them. */
const every: Record<string, Card> = {
  meeting: { id: 1, kind: 'meeting', title: 'Standup', body: '10:12 – 10:42, Google Meet', at: now + 600, until: now + 900, stay: null, keys: [{ label: 'Join', tone: 'primary' }, { label: 'Snooze 5 min', tone: 'plain' }, { label: 'Dismiss', tone: 'plain' }] },
  ask: { id: 2, kind: 'ask', title: 'Which branch should this target?', body: 'Clean up old branches, codex', at: null, until: null, stay: 12, keys: [{ label: 'main', tone: 'primary' }, { label: 'develop', tone: 'plain' }] },
  approval: { id: 3, kind: 'approval', title: 'Muse wants to run vercel/deploy_project', body: 'Yes is given in Orbit, with your passkey.', at: null, until: now + 840, stay: null, keys: [{ label: 'Open', tone: 'primary' }, { label: 'Deny', tone: 'danger' }] },
  alert: { id: 4, kind: 'alert', title: 'Social Vault is down', body: '', at: null, until: null, stay: 12, keys: [{ label: 'Open', tone: 'primary' }, { label: 'Later', tone: 'plain' }] },
  renewal: { id: 5, kind: 'renewal', title: 'Domain renews in 3 days', body: 'Auto renew is off.', at: null, until: null, stay: 8, keys: [] },
}
let waits = (q.get('cards') ?? 'meeting').split(',').map((k) => every[k]).filter(Boolean)
const deck = (): Deck => ({ cards: waits.slice(0, 3).map((c) => (state === 'hidden' ? { ...c, title: 'A meeting starts soon', body: '' } : c)), more: Math.max(0, waits.length - 3), hidden: state === 'hidden' })
const without = (id: unknown) => { waits = waits.filter((x) => x.id !== id); tellAll('cards', deck()) }
const show = (next: Partial<View>) => { view = { ...view, ...next }; heard.forEach((f) => f(view)) }

export async function call(command: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const { op, args: a } = args as { op?: string; args?: { key?: string; action?: string } }
  switch (command) {
    case 'view': return view
    case 'bar_looks': return { looks: looks(), width: { stacked: 55, text: 157, compact: 72, graph: 264 }[view.settings.bar_style] + 48 * Math.max(0, view.settings.bar.length - 2) }
    case 'latency_stats': return { warm: { n: 12, p50: 38, p95: 90, late: 0 }, cold: { n: 3, p50: 310, p95: 420, late: 0 } }
    case 'popover_shown': case 'painted': return true
    case 'notes_about': return { uses: q.get('uses') ?? 'cards', quiet: false, permission: 'granted', told_at: 0, error: '' }
    case 'notes_pause': return show({ paused_until: args.on ? now + 3600 : 0 })
    case 'cards': return { now: deck(), from: { x: Number(q.get('x') ?? 188), width: 52 } }
    case 'card_over': return false
    case 'card_add': waits = [every[String(args.kind)], ...waits]; return tellAll('cards', deck())
    case 'card_press': case 'card_gone': return without(args.id)
    case 'dev_about': return { ports: [{ port: 3000, pid: 4121, name: 'node', local: true }, { port: 5432, pid: 812, name: 'postgres', local: false }], containers: [{ name: 'redis', image: 'redis:7', status: 'Up 3 hours' }] }
    case 'dev_stop': return
    case 'dev_usage': { const d = new Date().toISOString().slice(0, 10); return { today: d, days: Array.from({ length: 14 }, (_, i) => ({ day: new Date(Date.now() - (13 - i) * 864e5).toISOString().slice(0, 10), tokens: 4e5 + ((i * 7) % 5) * 3e5, cost: 1 + (i % 4) })), tools: [{ tool: 'claude', tokens: 9e6, cost: 21.4 }, { tool: 'codex', tokens: 2e6, cost: 4.1 }], monthly: { USD: 40 } } }
    case 'mac_about': return win ? { ...mac, now: { ...mac.now, fans: [], cpu_temp: null, gpu_temp: null, gpu: null, battery: mac.now.battery && { ...mac.now.battery, health: null, cycles: null, watts: null }, cpu: mac.now.cpu && { ...mac.now.cpu, efficiency: 0 } } } : mac
    case 'ram_about': return { mem: mac.now.mem, apps: (mac.memory ?? []).filter((p) => p.app).map((p) => ({ name: p.app!, memory: p.memory })), pending: null, history: [] }
    case 'ram_free': return { at: Math.floor(Date.now() / 1000), auto: false, apps: args?.names, still: (args?.names as string[]).slice(1), before: 13.1 * G, after: 10.3 * G }
    case 'care_scan': {
      // Slow enough to see what the page shows meanwhile.
      const wait = Number(q.get('slow') ?? 0)
      for (let i = 1; wait && i <= 8; i++) {
        await new Promise((done) => setTimeout(done, wait / 8))
        tellAll('care-scan', { rule: ['caches', 'logs', 'derived_data', 'npm', 'homebrew', 'go_build', 'node_modules', 'worktrees'][i - 1], done: i - 1, of: 8, bytes: i * 0.7 * G, items: i * 3 })
      }
      return scan
    }
    case 'care_history': return [{ at: now - 3600, path: `${home}/Downloads/installer.dmg`, size: 0.6 * G, now: `${home}/.Trash/installer.dmg` }]
    case 'care_run': return { freed: 3 * G, trashed: 0, done: 3, failed: [] }
    case 'care_large': return [file('Movies/screen-recording.mov', 3.2 * G), file('Downloads/ubuntu.iso', 2.6 * G)]
    case 'care_doubles': return [[file('Downloads/report.pdf', 0.02 * G), file('Documents/report.pdf', 0.02 * G)]]
    case 'care_map': return { at: home, home, nodes: [['Library', 88 * G], ['Development', 41 * G], ['Movies', 12 * G], ['Downloads', 6 * G]].map(([name, size]) => ({ name, path: `${home}/${name}`, size, folder: true, free: false })) }
    case 'care_apps': return win ? [{ name: 'Docker Desktop', path: 'HKLM\\Docker Desktop', bundle: 'Docker Desktop', version: '4.40', size: 2.2 * G }, { name: 'Zoom Workplace', path: 'HKCU\\ZoomUMX', bundle: 'ZoomUMX', version: '6.1', size: 0.3 * G }] : [{ name: 'Docker', path: '/Applications/Docker.app', bundle: 'com.docker.docker', version: '4.40', size: 2.2 * G }, { name: 'Zoom', path: '/Applications/zoom.us.app', bundle: 'us.zoom.xos', version: '6.1', size: 0.3 * G }]
    case 'care_leftovers': return [file('Library/Caches/com.docker.docker', 0.4 * G)]
    case 'care_startup': return win ? [{ label: 'Example Updater', path: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', own: true, on: true, kept: false }, { label: 'OrbitLink', path: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', own: true, on: true, kept: true }, { label: 'SecurityHealth', path: 'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', own: false, on: true, kept: false }] : [{ label: 'com.example.updater', path: `${home}/Library/LaunchAgents/com.example.updater.plist`, own: true, on: true, kept: false }, { label: 'com.vendor.daemon', path: '/Library/LaunchDaemons/com.vendor.daemon.plist', own: false, on: true, kept: false }]
    case 'about': return about
    case 'last_log': return log
    case 'near': return [{ id: '1', name: 'windows-pc', os: 'windows' }, { id: '2', name: 'office-mac', os: 'macos' }]
    case 'hand_over': return 'K7QM-2XHP-9RTD'
    case 'handed': return true
    case 'take_over': throw 'wrong_code'
    case 'start': throw 'silent'
    case 'save': return show({ settings: args.settings as Settings })
    case 'unlock': return show({ hidden: false, snapshot })
    case 'sleep': return show({ awake: !args.on, sleeps: !!args.on })
    case 'exits': return { state: 'on', nodes: [{ id: '1', name: 'singapore', online: true, used: true }, { id: '2', name: 'tokyo', online: true, used: false }, { id: '3', name: 'home', online: false, used: false }] }
    case 'set_up': return { key: 'bWFkZS11cC1rZXktZm9yLXRoZS1wcmV2aWV3LW9ubHk=', url: 'https://orbit.example.com', id: true, secret: true }
    case 'focus': return show({ focus: { key: String(args.key), title: 'Ship the Today page', left: 60, worked: 0, planned: 60, running: true } })
    case 'focus_do': return show({ focus: args.what === 'done' || args.what === 'stop' ? null : { ...view.focus!, running: args.what !== 'pause', left: view.focus!.left || 10 } })
    case 'clipboard': return 'Your domain expires on 3 January. Auto renew is off.'
    case 'local': return op === 'log' ? { lines: log } : op === 'changes' ? waiting : op === 'clips' ? { clips: [{ id: 'c1', kind: 'text', text: 'pnpm build && pnpm test', app: 'Terminal', bytes: 23, at: Math.floor(Date.now() / 1000) - 120 }] } : {}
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

if (q.get('w') === 'cards') Object.assign(window, { mock: call })
