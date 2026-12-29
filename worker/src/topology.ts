// Puts the pieces of the map together. A module says what it knows in `topology`; adding one needs no
// change here. A module that is off says nothing, and one that fails is named instead of hiding the rest.
import type { TopoEdge, TopoNode, Topology } from '../../web/src/topology.ts'
import type { Registry, State } from './registry.ts'

export type { TopoEdge, TopoNode, Topology }
/** `aliases`: other ids this node answers to, so a module can point at a computer without knowing its device name. */
export type Piece = { nodes?: (TopoNode & { aliases?: string[] })[]; edges?: TopoEdge[] }

/** Orbit itself, which computers and agents send to. */
export const ORBIT = 'service:orbit'
export const CLOUDFLARE = 'account:cloudflare'
/** The device the VPS agent runs on, whatever its name is. */
export const SELF_DEVICE = 'device:@self'

/** How an account or source is doing. Old data is a warning, never "fine". */
export function sourceNode(state: State | null): Pick<TopoNode, 'mark' | 'at' | 'stale'> {
  if (!state) return { mark: 'unknown' }
  if (state.state === 'never') return { mark: state.error ? 'warn' : 'unknown', at: 0 }
  const stale = state.state === 'stale'
  return { mark: stale || state.error ? 'warn' : 'ok', at: state.ok_at, stale }
}

const known = (n: TopoNode) => (n.mark === 'unknown' ? 0 : 1)

export function assemble(pieces: { module: string; piece: Piece }[]): Pick<Topology, 'nodes' | 'edges'> {
  const nodes = new Map<string, TopoNode>()
  const alias = new Map<string, string>()
  const put = ({ aliases, ...n }: TopoNode & { aliases?: string[] }) => {
    for (const a of aliases ?? []) alias.set(a, n.id)
    const have = nodes.get(n.id)
    // Two modules can name one account. The one that can say how it is doing wins.
    if (!have || known(n) > known(have)) nodes.set(n.id, n)
  }
  put({ id: ORBIT, kind: 'service', name: 'Orbit', mark: 'ok' })
  put({ id: CLOUDFLARE, kind: 'account', name: 'Cloudflare', mark: 'unknown', href: '/cloudflare' })
  for (const { piece } of pieces) piece.nodes?.forEach(put)

  const edges = new Map<string, TopoEdge>()
  const all: TopoEdge[] = [{ from: ORBIT, to: CLOUDFLARE, kind: 'runs' }, ...pieces.flatMap((p) => p.piece.edges ?? [])]
  for (const e of all) {
    const from = alias.get(e.from) ?? e.from, to = alias.get(e.to) ?? e.to
    // A module appears once it has a connection; anything else has to be declared.
    for (const id of [from, to]) {
      const module = /^module:(.+)$/.exec(id)?.[1]
      if (module && !nodes.has(id)) nodes.set(id, { id, kind: 'module', name: module, mark: 'ok' })
    }
    // What points at a module that is off, or at something nobody declared, is left out.
    if (from !== to && nodes.has(from) && nodes.has(to)) edges.set(`${from} ${to} ${e.kind}`, { from, to, kind: e.kind })
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()] }
}

export async function topology(reg: Registry): Promise<Topology> {
  const off = await reg.disabled()
  const failed: string[] = []
  const pieces: { module: string; piece: Piece }[] = []
  // One after another: D1 and the Worker's CPU both prefer it, and there are few.
  for (const m of reg.modules) {
    if (!m.topology || off.has(m.id)) continue
    try {
      pieces.push({ module: m.id, piece: await m.topology(reg) })
    } catch {
      failed.push(m.id)
    }
  }
  return { ...assemble(pieces), failed }
}
