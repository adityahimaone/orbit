import { createHash, randomBytes } from 'node:crypto'

export const token = (n = 32) => randomBytes(n).toString('base64url')
export const sha256 = (v: string) => createHash('sha256').update(v).digest('hex')

export class HttpError extends Error {
  status: number
  // No parameter properties here: scripts/admin.mjs loads this file with Node's type stripping.
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export const json = (v: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json', ...headers } })

/** Reads a JSON object no larger than max bytes. */
/** `optional`: a request that sends nothing means {}. A browser that posts no body still has a stream here. */
export async function body(req: Request, max = 4096, optional = false): Promise<Record<string, unknown>> {
  const bad = new HttpError(400, 'bad_request')
  if (Number(req.headers.get('Content-Length') ?? 0) > max) throw bad
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const c of req.body ?? []) {
    size += (c as Uint8Array).byteLength
    if (size > max) throw bad
    chunks.push(c as Uint8Array)
  }
  if (optional && !size) return {}
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (v && typeof v === 'object' && !Array.isArray(v)) return v
  } catch { /* reported below */ }
  throw bad
}

/** The address of Orbit's own tools. */
export const SELF = 'orbit://self'
