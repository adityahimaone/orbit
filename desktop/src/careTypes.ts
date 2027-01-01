// What the Rust side says about the computer itself. The shapes are those of desktop/care.
export type Snapshot = {
  at: number
  cpu: { total: number; cores: number[]; efficiency: number; load: number } | null
  mem: { total: number; used: number; wired: number; compressed: number; swap_used: number; pressure: 'normal' | 'warning' | 'critical' } | null
  net: { up: number; down: number; interface: string; sent: number; received: number } | null
  disk: { total: number; free: number; read: number; write: number } | null
  battery: { percent: number; charging: boolean; plugged: boolean; cycles: number | null; health: number | null; temp: number | null; watts: number | null; minutes_left: number | null } | null
  cpu_temp: number | null
  gpu_temp: number | null
  gpu: number | null
  fans: { rpm: number; min: number; max: number; target: number; forced: boolean }[]
  uptime: number
}
export type Point = { at: number; cpu: number; mem: number; temp: number | null; down: number; up: number }
export type Process = { pid: number; name: string; app: string | null; memory: number; cpu: number }
export type Helper = { installed: boolean; running: boolean; old: boolean; bundled: boolean; sum: string | null; gave: 'hot' | 'silent' | 'time' | 'refused' | 'blind' | null }
export type Mac = { now: Snapshot; recent: Point[]; day: Point[]; memory?: Process[]; busy?: Process[]; helper: Helper; sensors: number }
export type Found = { id: number; rule: string; group: 'system' | 'browser' | 'developer'; risk: 'safe' | 'check' | 'careful'; action: 'trash' | 'delete'; name: string; path: string; size: number; ticked: boolean; busy: string | null }
export type Scan = { found: Found[]; closed: string[] }
export type Outcome = { freed: number; trashed: number; done: number; failed: [string, string][] }
export type Cleaned = { at: number; path: string; size: number; now: string | null }
export type LargeFile = { path: string; size: number; changed: number; read: number; kind: 'video' | 'image' | 'audio' | 'archive' | 'document' | 'other' }
export type MapNode = { name: string; path: string; size: number; folder: boolean; free: boolean }
export type DiskMap = { at: string; home: string; nodes: MapNode[] }
export type AppInfo = { name: string; path: string; bundle: string; version: string; size: number }
export type StartupItem = { label: string; path: string; own: boolean; on: boolean; kept: boolean }
export type Speed = { down: number; up: number; responsiveness: number | null }

export type RamEntry = { at: number; auto: boolean; apps: string[]; still: string[]; before: number | null; after: number | null }
export type RamAbout = { mem: { used: number; total: number; pressure: 'normal' | 'warning' | 'critical' } | null; apps: { name: string; memory: number }[]; pending: { in: number; apps: string[] } | null; history: RamEntry[] }
