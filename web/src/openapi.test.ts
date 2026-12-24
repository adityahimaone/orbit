import { describe, expect, it } from 'vitest'
import { readApi, readQueries } from './openapi'

const spec = `openapi: 3.0.0
info: { title: Shop }
servers: [{ url: /v2 }]
components:
  securitySchemes: { key: { type: apiKey, in: header, name: X-Key } }
  parameters: { limit: { name: limit, in: query, schema: { type: integer } } }
  schemas:
    Item: { type: object, required: [name], properties: { name: { type: string, example: x }, parent: { $ref: '#/components/schemas/Item' } } }
paths:
  /items/{id}:
    parameters: [{ name: id, in: path, required: true, schema: { type: string } }]
    get: { operationId: getItem, summary: One item, parameters: [{ $ref: '#/components/parameters/limit' }, { name: Authorization, in: header }] }
    put: { requestBody: { required: true, content: { application/json: { schema: { $ref: '#/components/schemas/Item' } } } } }
    delete: { deprecated: true }
`

describe('an API description', () => {
  it('becomes operations with their input, whatever refers to what', () => {
    const api = readApi(spec, 'https://shop.example.dev/openapi.yaml')!
    expect(api).toMatchObject({ name: 'Shop', base: 'https://shop.example.dev/v2', auth: 'bearer', place: 'header:X-Key' })
    expect(api.operations.map((o) => [o.name, o.method, o.path, o.body])).toEqual([['get_item', 'GET', '/items/{id}', false], ['put_items_id', 'PUT', '/items/{id}', true]])
    expect(api.operations[0]).toMatchObject({ description: 'One item', params: [{ name: 'limit', in: 'query', required: false }, { name: 'id', in: 'path', required: true }], inputSchema: { properties: { limit: { type: 'integer' }, id: { type: 'string' } }, required: ['id'] } })
    expect(api.operations[1].inputSchema).toEqual({ type: 'object', properties: { id: { type: 'string' }, body: { type: 'object', required: ['name'], properties: { name: { type: 'string' }, parent: {} } } }, required: ['id', 'body'] })
  })

  it('says where to sign in and which scopes each operation needs', () => {
    const d = { openapi: '3.0.0', servers: [{ url: 'https://api.example.dev' }], security: [{ login: ['read'] }], components: { securitySchemes: { key: { type: 'apiKey', in: 'query', name: 'k' }, login: { type: 'oauth2', flows: { authorizationCode: { authorizationUrl: 'https://login.example.dev/a', tokenUrl: '/t', scopes: {} } } } } },
      paths: { '/x': { get: { operationId: 'a' }, post: { operationId: 'b', security: [{ key: [] }, { login: ['read', 'write'] }] }, delete: { operationId: 'c', security: [] } } } }
    expect(readApi(JSON.stringify(d), 'https://api.example.dev/spec')).toMatchObject({ auth: 'oauth', place: '', sign_in: { authorize: 'https://login.example.dev/a', token: 'https://api.example.dev/t' }, scopes: { a: ['read'], b: ['read', 'write'] } })
  })

  it('may be the older Swagger, and other text is not one', () => {
    const old = { swagger: '2.0', host: 'a.example.dev', basePath: '/api/', paths: { '/x': { post: { parameters: [{ in: 'body', name: 'b', schema: { type: 'object' } }, { in: 'query', name: 'q', type: 'string' }] } } } }
    expect(readApi(JSON.stringify(old))).toMatchObject({ base: 'https://a.example.dev/api', auth: 'none', operations: [{ name: 'post_x', body: true, inputSchema: { properties: { q: { type: 'string' } } } }] })
    for (const x of ['hello', '{', '{"openapi":"3"}', '- a\n- b']) expect(readApi(x), x).toBe(null)
  })
})

describe('GraphQL text', () => {
  it('becomes one operation per named query', () => {
    const [a, b] = readQueries('# Finds issues\nquery FindIssues($q: String!, $n: Int = 5, $ids: [ID!]) { issues { id } }\n\nmutation Close($id: ID!) { close(id: $id) { ok } }')
    expect(a).toMatchObject({ name: 'find_issues', description: 'Finds issues', inputSchema: { properties: { q: { type: 'string' }, n: { type: 'integer' }, ids: { type: 'array', items: { type: 'string' } } }, required: ['q'] } })
    expect(b.query).toBe('mutation Close($id: ID!) { close(id: $id) { ok } }')
    expect(readQueries('{ issues }')).toEqual([])
  })
})
