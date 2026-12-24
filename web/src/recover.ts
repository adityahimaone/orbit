// Every deploy replaces the hashed files, so a tab from before it can ask for a chunk that is gone.
// A reload gets the new version. At most one per minute, so a chunk that stays broken can not loop.
const KEY = 'orbit.recovered'
const PAUSE = 60_000

/** The file named in a failed import, when the browser says which one (Safari does not). */
export function chunkOf(message: string, origin: string): string | null {
  const url = /https?:\/\/[^\s'")]+/.exec(message)?.[0]
  return url?.startsWith(`${origin}/assets/`) ? url : null
}

export const mayReload = (last: number, now: number, online: boolean) => online && !(now - last < PAUSE)

let busy = false
/** True while the page is about to reload itself. */
export const recovering = () => busy

export function watchChunks() {
  addEventListener('vite:preloadError', (e) => {
    if (busy || !mayReload(Number(sessionStorage.getItem(KEY)), Date.now(), navigator.onLine)) return
    busy = true
    sessionStorage.setItem(KEY, String(Date.now()))
    const chunk = chunkOf(String((e as Event & { payload?: Error }).payload?.message), location.origin)
    // A plain reload would reuse a bad cached answer for this file, so ask the server again first.
    const again = chunk ? fetch(chunk, { cache: 'reload', signal: AbortSignal.timeout(5000) }).catch(() => {}) : Promise.resolve()
    void again.then(() => location.reload())
  })
}
