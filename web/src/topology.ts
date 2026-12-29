// The map of what Orbit knows: things, and how one depends on another. The Worker builds it from the
// modules (worker/src/topology.ts) and the Hub draws it. Nothing in it is typed by hand or guessed.
import { rank, type Mark } from './format'

export type NodeKind = 'module' | 'service' | 'device' | 'account'
/** Read from `from` to `to`: A runs on B, A depends on B, A syncs to B. */
export type EdgeKind = 'runs' | 'depends' | 'syncs'
export type TopoNode = {
  id: string
  kind: NodeKind
  /** A proper name. A module is named by the browser, from its id. */
  name: string
  mark: Mark
  /** When the data behind `mark` was read. Missing for what is not read from anywhere. */
  at?: number
  stale?: boolean
  href?: string
  /** Which logo to look for: a catalogue app or an operating system. */
  icon?: string
}
export type TopoEdge = { from: string; to: string; kind: EdgeKind }
export type Topology = { nodes: TopoNode[]; edges: TopoEdge[]; failed: string[] }

/** Modules on the left, what runs in the middle, what it stands on to the right. */
export const COLUMNS = [['module'], ['service'], ['device', 'account']] as const satisfies readonly (readonly NodeKind[])[]

/**
 * The order within each column. The right column goes by kind and name. The others follow where their
 * neighbours are, so lines cross less.
 */
export function arrange(nodes: TopoNode[], edges: TopoEdge[]): TopoNode[][] {
  const columns = COLUMNS.map((kinds) => nodes.filter((n) => (kinds as readonly NodeKind[]).includes(n.kind))
    .sort((a, b) => a.kind.localeCompare(b.kind) * -1 || a.name.localeCompare(b.name)))
  const row = new Map<string, number>()
  const place = (list: TopoNode[]) => list.forEach((n, i) => row.set(n.id, i))
  place(columns[2])
  for (const c of [1, 0]) {
    const middle = (n: TopoNode) => {
      const rows = neighbours(n.id, edges).map((id) => row.get(id)).filter((v): v is number => v !== undefined)
      return rows.length ? rows.reduce((a, b) => a + b, 0) / rows.length : Infinity
    }
    columns[c].sort((a, b) => middle(a) - middle(b) || a.name.localeCompare(b.name))
    place(columns[c])
  }
  return columns
}

/** Two letters for what has no logo: "Social Vault" is SV. A short name in capitals, such as IDX, stays whole. */
export function initials(name: string) {
  const words = name.split(/[\s_-]+/).filter(Boolean)
  if (words.length > 1) return (words[0][0] + words[1][0]).toUpperCase()
  const word = words[0] ?? ''
  return word.length <= 4 && word === word.toUpperCase() ? word : word.slice(0, 2).toUpperCase()
}

export const neighbours = (id: string, edges: TopoEdge[]) => edges.flatMap((e) => (e.from === id ? [e.to] : e.to === id ? [e.from] : []))

/** The connections of one node, worst other end first. `out`: the node is the one that runs, depends or syncs. */
export function links(id: string, t: Pick<Topology, 'nodes' | 'edges'>) {
  const byId = new Map(t.nodes.map((n) => [n.id, n]))
  return t.edges.flatMap((e) => {
    const out = e.from === id
    const other = byId.get(out ? e.to : e.from)
    return (out || e.to === id) && other ? [{ kind: e.kind, out, node: other }] : []
  }).sort((a, b) => Number(b.out) - Number(a.out) || rank[a.node.mark] - rank[b.node.mark] || a.node.name.localeCompare(b.node.name))
}
