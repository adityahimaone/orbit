// Copies a new password and empties the clipboard later. A browser only lets a page write the
// clipboard while it is in front, so a late clear waits until the owner comes back.
export const CLEAR_AFTER = 30

let timer = 0
let waiting: (() => void) | null = null

export function cancelClear() {
  clearTimeout(timer)
  if (waiting) removeEventListener('focus', waiting)
  waiting = null
}

export async function copyAndClear(text: string, cleared: () => void) {
  await navigator.clipboard.writeText(text)
  cancelClear()
  const clear = () => navigator.clipboard.writeText('').then(() => { cancelClear(); cleared() }, () => {
    if (waiting) return
    waiting = () => { waiting = null; void clear() }
    addEventListener('focus', waiting, { once: true })
  })
  timer = window.setTimeout(clear, CLEAR_AFTER * 1000)
}
