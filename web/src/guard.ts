// Keeps the screen in step with the lock. The Worker decides whether a session is locked; this
// reports input, and covers a page that should no longer be readable.
import { api } from './api'

/** The lock times of the account. live.ts refreshes them with every change check. */
export const policy: { idle: number; away: number | 'off' } = { idle: 900, away: 'off' }

/** Input is reported at most once a minute, and more often when the lock is short. */
export const pingGap = (idle: number) => Math.min(60, idle / 6) * 1000

/** How long a hidden page may stay readable. */
export const coverAfter = ({ idle, away }: typeof policy) => (away === 'off' ? idle : Math.min(idle, away)) * 1000

/** Time for another Orbit tab to say that it is visible, before "at once" locks. A reload is over sooner. */
const ANSWER = 500

/** `check` asks the server whether the session is still open and shows the sign-in page if not. */
export function guard(check: () => Promise<unknown>): () => void {
  const tabs = new BroadcastChannel('orbit')
  let pinged = 0
  let later = 0
  let hiddenAt = 0
  let timer = 0
  let leaving = 0

  const cover = (on: boolean) => document.documentElement.toggleAttribute('data-covered', on)
  const ping = () => {
    clearTimeout(later)
    later = 0
    pinged = Date.now()
    api('/api/auth/ping', 'POST').catch(() => {})
  }
  const input = () => {
    const wait = pinged + pingGap(policy.idle) - Date.now()
    if (wait <= 0) ping()
    else later ||= window.setTimeout(ping, wait)
  }
  const lockNow = () => {
    leaving = 0
    return fetch('/api/auth/lock', { method: 'POST', keepalive: true }).catch(() => {})
  }

  const hide = () => {
    // Input that was not reported yet is reported now, so that it does not count as later input.
    if (later) ping()
    hiddenAt = Date.now()
    if (policy.away === 0) {
      cover(true)
      tabs.postMessage('who')
      leaving = window.setTimeout(lockNow, ANSWER)
    } else timer = window.setTimeout(cover, coverAfter(policy), true)
  }
  const show = async () => {
    clearTimeout(timer)
    clearTimeout(leaving)
    tabs.postMessage('here')
    const gone = Date.now() - hiddenAt
    // Phones stop timers in the background, so the lock may still have to happen.
    const late = leaving && gone > ANSWER * 4
    leaving = 0
    if (gone < coverAfter(policy)) return cover(false)
    cover(true)
    if (late) await lockNow()
    await check()
    cover(false)
  }
  const change = () => { if (document.hidden) hide(); else void show() }

  tabs.onmessage = ({ data }) => {
    if (data === 'who' && !document.hidden) tabs.postMessage('here')
    if (data === 'here' && leaving) { clearTimeout(leaving); leaving = 0 }
  }
  addEventListener('pointerdown', input)
  addEventListener('keydown', input)
  document.addEventListener('visibilitychange', change)
  return () => {
    removeEventListener('pointerdown', input)
    removeEventListener('keydown', input)
    document.removeEventListener('visibilitychange', change)
    for (const t of [later, timer, leaving]) clearTimeout(t)
    tabs.close()
  }
}
