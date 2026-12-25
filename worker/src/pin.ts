// The PIN unlocks an existing session, and lets a new device register its own passkey. The pepper is a Worker secret, not in D1, so a
// copy of the database is not enough to brute-force a short PIN. The iteration count is low
// on purpose: it has to fit the Worker CPU limit, and the pepper does the real protecting.
import { createHmac, pbkdf2Sync, randomBytes, timingSafeEqual } from 'node:crypto'

export const MAX_TRIES = 5
const ITERATIONS = 10_000

const hash = (pepper: string, pin: string, salt: Buffer) => pbkdf2Sync(createHmac('sha256', pepper).update(pin).digest(), salt, ITERATIONS, 32, 'sha256')

export async function setPin(db: D1Database, pepper: string, pin: string, now: number) {
  const salt = randomBytes(16)
  await db.prepare(`INSERT INTO pin (id, hash, salt, failed_count, changed_at) VALUES (1,?,?,0,?)
    ON CONFLICT(id) DO UPDATE SET hash=excluded.hash, salt=excluded.salt, failed_count=0, changed_at=excluded.changed_at`)
    .bind(hash(pepper, pin, salt).toString('hex'), salt.toString('hex'), now).run()
}

export type PinResult = 'ok' | 'too_many' | 'none' | { left: number }

/** Counts the attempt before checking it, so parallel guesses can not exceed MAX_TRIES. */
export async function verifyPin(db: D1Database, pepper: string, pin: string): Promise<PinResult> {
  const r = await db.prepare('UPDATE pin SET failed_count = failed_count + 1 WHERE id = 1 RETURNING hash, salt, failed_count').first<{ hash: string; salt: string; failed_count: number }>()
  if (!r) return 'none'
  if (r.failed_count > MAX_TRIES) return 'too_many'
  if (pin.length > 64 || !timingSafeEqual(Buffer.from(r.hash, 'hex'), hash(pepper, pin, Buffer.from(r.salt, 'hex')))) {
    return r.failed_count === MAX_TRIES ? 'too_many' : { left: MAX_TRIES - r.failed_count }
  }
  await db.prepare('UPDATE pin SET failed_count = 0 WHERE id = 1').run()
  return 'ok'
}
