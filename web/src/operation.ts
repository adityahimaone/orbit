// One call of an API that does not speak MCP. The browser reads these from an API description,
// the owner picks some, and the Worker checks and runs them. Both use this file.

export type Param = { name: string; in: 'path' | 'query' | 'header'; required: boolean }
export type Operation = {
  name: string
  description: string
  /** For GraphQL the query text; `path` is then empty. */
  query?: string
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  path: string
  params: Param[]
  /** Whether the argument `body` is sent as JSON. */
  body: boolean
  inputSchema: Record<string, unknown>
}
export const MAX_OPERATIONS = 100
export const readsOnly = (o: Operation) => (o.query ? /^\s*(query\b|\{)/.test(o.query) : o.method === 'GET')
export const operationName = (v: string) => v.replace(/([a-z\d])([A-Z])/g, '$1_$2').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase().slice(0, 60)
