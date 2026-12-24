export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: body === undefined ? {} : { 'Content-Type': 'application/json' } })
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    if (res.status === 401 || res.status === 423) window.dispatchEvent(new Event('orbit:auth'))
    throw new ApiError(res.status, data?.error ?? `Gagal (${res.status})`)
  }
  return data as T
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
