// Turns an OpenAPI or Swagger description into operations, and GraphQL queries too.
import { parse } from 'yaml'
import { type Operation, operationName, type Param } from './operation'

export type SignInAt = { authorize: string; token: string; scope: string }
/** `scopes` says what each operation needs from a browser sign-in. */
export type Api = { name: string; base: string; auth: 'none' | 'bearer' | 'oauth'; place: string; operations: Operation[]; sign_in: SignInAt | null; scopes: Record<string, string[]> }
type Node = Record<string, any>
const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const
const object = (v: unknown): v is Node => !!v && typeof v === 'object' && !Array.isArray(v)

/** Replaces references by what they point to. A schema that contains itself ends in "anything". */
function inline(root: Node, v: unknown, open: string[] = []): unknown {
  if (Array.isArray(v)) return v.map((x) => inline(root, x, open))
  if (!object(v)) return v
  if (typeof v.$ref === 'string') {
    if (!v.$ref.startsWith('#/') || open.includes(v.$ref) || open.length > 6) return {}
    const target = v.$ref.slice(2).split('/').reduce<any>((o, k) => o?.[decodeURIComponent(k).replaceAll('~1', '/').replaceAll('~0', '~')], root)
    return inline(root, target ?? {}, [...open, v.$ref])
  }
  // Examples and vendor fields only cost an agent's context.
  return Object.fromEntries(Object.entries(v).filter(([k]) => !/^(x-|example|externalDocs$|xml$)/.test(k)).map(([k, x]) => [k, inline(root, x, open)]))
}

const schemes = (root: Node) => Object.entries<Node>(root.components?.securitySchemes ?? root.securityDefinitions ?? {}).map(([name, s]) => [name, inline(root, s) as Node] as const)

/** The sign-in through a browser that the API describes, and the name it has there. */
function signIn(root: Node, from: string) {
  for (const [name, s] of schemes(root)) {
    const f = s.type === 'oauth2' && (s.flows?.authorizationCode ?? (s.flow === 'accessCode' ? s : null))
    const at = (v: unknown) => { try { return new URL(String(v), from || undefined).href } catch { return '' } }
    if (f && at(f.authorizationUrl) && at(f.tokenUrl)) return { name, authorize: at(f.authorizationUrl), token: at(f.tokenUrl) }
  }
  return null
}

/** Which key the API wants, and where. */
function auth(root: Node): Pick<Api, 'auth' | 'place'> {
  const all = schemes(root).map(([, s]) => s)
  if (!all.length) return { auth: 'none', place: '' }
  const key = all.some((s) => s.type === 'oauth2' || (s.type === 'http' && /^bearer$/i.test(s.scheme))) ? undefined : all.find((s) => s.type === 'apiKey' && s.in !== 'cookie')
  return { auth: 'bearer', place: key ? `${key.in}:${key.name}` : '' }
}

function base(root: Node, from: string) {
  const servers = Array.isArray(root.servers) ? root.servers : []
  const [first] = servers
  const raw = first ? String(first.url).replace(/\{(\w+)\}/g, (_, k) => first.variables?.[k]?.default ?? '') : root.host ? `https://${root.host}${root.basePath ?? ''}` : '/'
  try { return new URL(raw, from || undefined).href.replace(/\/+$/, '') } catch { return '' }
}

export function readApi(text: string, from = ''): Api | null {
  let root: unknown
  try { root = text.trimStart().startsWith('{') ? JSON.parse(text) : parse(text, { maxAliasCount: 50 }) } catch { return null }
  if (!object(root) || !(root.openapi || root.swagger) || !object(root.paths)) return null
  const names = new Set<string>(), operations: Operation[] = []
  const at = signIn(root, from), scopes: Api['scopes'] = {}
  for (const [path, item] of Object.entries<Node>(root.paths)) {
    for (const method of METHODS) {
      const op = item?.[method]
      if (!object(op) || op.deprecated) continue
      const params: Param[] = [], properties: Node = {}, required: string[] = []
      let body = false
      const send = (schema: unknown, needed: boolean) => { body = true; properties.body = inline(root as Node, schema ?? {}); if (needed) required.push('body') }
      const seen = new Set<string>()
      // The operation's own parameters come first, because they replace those of the path.
      for (const raw of [...(op.parameters ?? []), ...(item.parameters ?? [])]) {
        const p = inline(root as Node, raw) as Node
        if (p.in === 'body') { send(p.schema, !!p.required); continue }
        if (!['path', 'query', 'header'].includes(p.in) || seen.has(p.name) || /^(authorization|accept|content-type|cookie|host)$/i.test(p.name)) continue
        seen.add(p.name)
        params.push({ name: p.name, in: p.in, required: p.in === 'path' || !!p.required })
        const { name: _n, in: _i, required: _r, schema, description, ...rest } = p
        properties[p.name] = { ...(schema ?? (p.type ? rest : {})), ...(description ? { description } : {}) }
        if (p.in === 'path' || p.required) required.push(p.name)
      }
      const request = inline(root as Node, op.requestBody) as Node | undefined
      const kind = Object.keys(request?.content ?? {}).find((k) => /[/+]json\b/.test(k))
      if (kind) send(request!.content[kind].schema, !!request!.required)
      let name = operationName(op.operationId || `${method}_${path}`) || method
      for (let n = 2; names.has(name); n++) name = `${name.replace(/_\d+$/, '')}_${n}`
      names.add(name)
      const needs = (Array.isArray(op.security ?? root.security) ? op.security ?? root.security : []).map((x: Node) => at && x?.[at.name]).find(Array.isArray)
      if (needs?.length) scopes[name] = needs.map(String)
      const about = [op.summary, op.description].filter((x, i, all) => typeof x === 'string' && x.trim() && all.indexOf(x) === i).join('. ').replace(/\s+/g, ' ').slice(0, 1000)
      operations.push({ name, description: about || `${method.toUpperCase()} ${path}`, method: method.toUpperCase() as Operation['method'], path, params, body, inputSchema: { type: 'object', properties, ...(required.length ? { required: [...new Set(required)] } : {}) } })
    }
  }
  return { name: String(root.info?.title ?? '').slice(0, 60), base: base(root, from), ...auth(root), ...(at ? { auth: 'oauth' as const, place: '' } : {}), operations, sign_in: at && { authorize: at.authorize, token: at.token, scope: '' }, scopes }
}

const SCALARS: Record<string, string> = { Int: 'integer', Float: 'number', String: 'string', ID: 'string', Boolean: 'boolean' }

function variable(type: string): Node {
  const plain = type.replace(/!$/, '')
  return plain.startsWith('[') ? { type: 'array', items: variable(plain.slice(1, -1)) } : SCALARS[plain] ? { type: SCALARS[plain] } : { description: `GraphQL type ${plain}` }
}

/** Every named query or mutation becomes one operation. Its variables are the input. */
export function readQueries(text: string): Operation[] {
  const starts = [...text.matchAll(/^[ \t]*(query|mutation)\s+(\w+)\s*(?:\(([^)]*)\))?/gm)]
  return starts.map((m, i) => {
    const query = text.slice(m.index, starts[i + 1]?.index).trim()
    const variables = [...(m[3] ?? '').matchAll(/\$(\w+)\s*:\s*([\w![\]]+)(\s*=)?/g)]
    const needed = variables.filter((v) => v[2].endsWith('!') && !v[3]).map((v) => v[1])
    // A comment on the line above says what it is for.
    const about = /#[ \t]*(.+)\n[ \t]*$/.exec(text.slice(0, m.index))?.[1]
    return { name: operationName(m[2]), description: about ?? `GraphQL ${m[1]} ${m[2]}`, query, method: 'POST', path: '', params: [], body: false,
      inputSchema: { type: 'object', properties: Object.fromEntries(variables.map((v) => [v[1], variable(v[2])])), ...(needed.length ? { required: needed } : {}) } }
  })
}
