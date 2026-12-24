// Patterns that name many tools at once. The Worker uses this file too.

/** `server/tool`, both with * for any text. */
export const PATTERN = /^[a-z0-9*-]{1,40}\/[\w./:*-]{1,128}$/

/** Whether `*` in the pattern can stand for the missing text. Takes linear steps per star. */
export function matches(pattern: string, path: string): boolean {
  const [first, ...rest] = pattern.split('*')
  if (!rest.length) return pattern === path
  const last = rest.pop()!
  if (!path.startsWith(first) || path.length < first.length + last.length || !path.endsWith(last)) return false
  let at = first.length
  for (const part of rest) {
    at = path.indexOf(part, at)
    if (at < 0) return false
    at += part.length
  }
  return at <= path.length - last.length
}
