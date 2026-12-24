import type { Registry } from '../registry.ts'

export class StatusError extends Error {
  constructor(public status: number) { super(`status ${status}`) }
}

/** Authenticated GET. Never follows redirects, so a token only reaches the given URL; errors never contain it. */
export async function getJSON<T>(reg: Registry, url: string, bearer: string, headers: Record<string, string> = {}): Promise<T> {
  let res: Response
  try {
    res = await reg.deps.fetch(url, { headers: { Authorization: `Bearer ${bearer}`, ...headers }, redirect: 'manual', signal: AbortSignal.timeout(15_000) })
  } catch {
    throw new Error('unreachable')
  }
  if (res.status !== 200) throw new StatusError(res.status)
  return res.json() as Promise<T>
}
