import { t, tx } from './i18n'

/** Words for an error code. Codes about MCP servers and computers have theirs in the hub. */
export const reason = (code: string, fallback = code) => tx(`errors.${code}`, tx(`tools.error.${code}`, fallback))

/** `code` is what the server said; `message` is its translation. */
export class ApiError extends Error {
  constructor(public status: number, public code: string) {
    super(reason(code, t('errors.generic', { status })))
  }
}

export async function request(path: string, method = 'GET', body?: unknown): Promise<Response> {
  const res = await fetch(path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: body === undefined ? {} : { 'Content-Type': 'application/json' } })
    .catch(() => { throw new ApiError(0, 'network') })
  if (!res.ok) {
    if (res.status === 401 || res.status === 423) window.dispatchEvent(new Event('orbit:auth'))
    throw new ApiError(res.status, (await res.json().catch(() => null))?.error ?? '')
  }
  return res
}

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  return (await request(path, method, body)).json().catch(() => null) as Promise<T>
}

type Start = { id: string; options: { publicKey: never } }

export async function register(code: string) {
  const s = await api<Start>('/api/auth/register/start', 'POST', { code })
  const cred = (await navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(s.options.publicKey) })) as PublicKeyCredential
  await api(`/api/auth/register/finish?id=${encodeURIComponent(s.id)}&label=${encodeURIComponent(navigator.platform || 'passkey')}`, 'POST', cred.toJSON())
}

export async function login() {
  const s = await api<Start>('/api/auth/login/start', 'POST')
  const cred = (await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(s.options.publicKey) })) as PublicKeyCredential
  await api(`/api/auth/login/finish?id=${encodeURIComponent(s.id)}`, 'POST', cred.toJSON())
}

/** For a request that must carry proof of who is at the screen, see parts/StepUp. */
export type Proof = { pin: string } | { passkey: { id: string; response: unknown } }

export async function proveWithPasskey(): Promise<Proof> {
  const s = await api<Start>('/api/auth/login/start', 'POST')
  const cred = (await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(s.options.publicKey) })) as PublicKeyCredential
  return { passkey: { id: s.id, response: cred.toJSON() } }
}
