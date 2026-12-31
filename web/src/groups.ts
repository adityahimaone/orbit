/** Every feature belongs to one group, and the group gives it its colour. See docs/adr/0005. */
export type FeatureGroup = 'infra' | 'data' | 'agents' | 'work'

const of: Record<string, FeatureGroup> = {
  apps: 'infra', devices: 'infra', cloudflare: 'infra', usage: 'infra', disk: 'infra', bars: 'infra', memory: 'infra', tls: 'infra', deploys: 'infra',
  databases: 'data', proof: 'data', logs: 'data', activity: 'data', vault: 'data', passwords: 'data',
  runs: 'agents', t3: 'agents', t3code: 'agents', browser: 'agents', harness: 'agents', tools: 'agents', jev: 'agents', gateway: 'agents', context: 'agents',
  kanban: 'work', github: 'work', mail: 'work', renewal: 'work', costs: 'work', office: 'work', next: 'work',
}
export const groupOf = (id: string): FeatureGroup | undefined => of[id]

/** `/kanban/runs` is about agents, `/kanban` about work. */
export function groupOfPath(path: string): FeatureGroup | undefined {
  const [first, second] = path.split('?')[0].split('/').slice(1)
  return (second && first === 'kanban' ? of[second] : undefined) ?? of[first]
}
