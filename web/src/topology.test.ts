import { describe, expect, it } from 'vitest'
import { arrange, initials, links, neighbours, type TopoEdge, type TopoNode } from './topology'

const n = (id: string, mark: TopoNode['mark'] = 'ok'): TopoNode => ({ id, kind: id.split(':')[0] as TopoNode['kind'], name: id.split(':')[1], mark })
const nodes = [n('module:apps'), n('service:b'), n('service:a'), n('device:one'), n('device:two', 'danger'), n('account:cf')]
const edges: TopoEdge[] = [
  { from: 'service:a', to: 'device:two', kind: 'runs' },
  { from: 'service:b', to: 'device:one', kind: 'runs' },
  { from: 'module:apps', to: 'device:one', kind: 'depends' },
]

describe('topology', () => {
  it('puts devices before accounts and orders the rest by where it points', () => {
    const [modules, services, right] = arrange(nodes, edges)
    expect(modules.map((x) => x.id)).toEqual(['module:apps'])
    expect(right.map((x) => x.id)).toEqual(['device:one', 'device:two', 'account:cf'])
    expect(services.map((x) => x.id)).toEqual(['service:b', 'service:a'])
  })

  it('shortens a name to what fits in an icon', () => {
    expect(['Social Vault', 'social-vault', 'IDX', 'Tailmon', '9Router', 'CPNS'].map(initials)).toEqual(['SV', 'SV', 'IDX', 'TA', '9R', 'CPNS'])
  })

  it('lists both directions of a node', () => {
    expect(neighbours('device:one', edges)).toEqual(['service:b', 'module:apps'])
    expect(links('device:one', { nodes, edges }).map((l) => [l.node.id, l.out, l.kind])).toEqual([['module:apps', false, 'depends'], ['service:b', false, 'runs']])
    expect(links('service:a', { nodes, edges })).toMatchObject([{ out: true, kind: 'runs' }])
  })
})
