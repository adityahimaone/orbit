import { describe, expect, it } from 'vitest'
import { apiQuery, exportFile, pageUrl, parseFilters, sameLog, withFilter } from './logQuery'

describe('log filters in the address', () => {
  it('round-trips every filter and drops unknown keys', () => {
    const url = '/logs?q=disk+full&from=2026-12-01&to=2026-12-02&log=sync&module=devices&source=tailscale&level=error&actor=agent&action=sync.failed&status=error&order=asc&page=3'
    expect(pageUrl(parseFilters(url))).toBe(url)
    expect(pageUrl(parseFilters('/logs?nope=1&page=-4'))).toBe('/logs')
  })

  it('goes back to page one when a filter changes, and removes empty ones', () => {
    const f = parseFilters('/logs?level=error&page=5')
    expect(withFilter(f, 'module', 'github')).toEqual({ level: 'error', module: 'github', page: 1 })
    expect(withFilter(f, 'level', '')).toEqual({ page: 1 })
    expect(withFilter(f, 'page', '2').page).toBe(2)
  })

  it('joins export chunks and pins the end time', async () => {
    const seen: string[] = []
    const server = (bodies: string[]) => async (path: string) => {
      seen.push(path)
      const n = Number(new URLSearchParams(path.split('?')[1]).get('chunk'))
      return new Response(bodies[n - 1], { headers: n < bodies.length ? { 'X-Next-Chunk': String(n + 1) } : {} })
    }
    expect(await exportFile(parseFilters('/logs?page=4'), 'csv', server(['a\r\nb\r\n', 'c\r\n']), 5000)).toBe('a\r\nb\r\nc\r\n')
    expect(seen.every((p) => p.includes('to=5') && !p.includes('page='))).toBe(true)
    expect(JSON.parse(await exportFile(parseFilters('/logs'), 'json', server(['[1]', '[2]'])))).toEqual([1, 2])
  })

  it('turns chosen days into the local start and end in seconds', () => {
    const q = apiQuery(parseFilters('/logs?from=2026-12-24&to=2026-12-24'))
    expect(Number(q.get('to')) - Number(q.get('from'))).toBe(86399)
    expect(Number(q.get('from'))).toBe(new Date(2026, 11, 24).getTime() / 1000)
    expect(apiQuery(parseFilters('/logs?from=junk')).has('from')).toBe(false)
  })
})

it('knows when rows on screen belong to another log', () => {
  expect(sameLog('log=alert', 'log=dns')).toBe(false)
  expect(sameLog('log=dns&page=2', 'log=dns&level=warn')).toBe(true)
  expect(sameLog('', 'log=audit')).toBe(false)
})
