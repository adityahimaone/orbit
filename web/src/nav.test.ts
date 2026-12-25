import { describe, expect, it } from 'vitest'
import { canonical, locate, pages } from './nav'

describe('menu', () => {
  it('gives every page its own address', () => {
    expect(new Set(pages.map((p) => p.to)).size).toBe(pages.length)
    for (const p of pages) expect(locate(p.to).child?.to ?? locate(p.to).entry.to).toBe(p.to)
  })

  it('finds the section of a detail view and of an unknown address', () => {
    expect(locate('/tools?app=github').child?.to).toBe('/tools')
    expect(locate('/tools/add').entry.id).toBe('tools')
    expect(locate('/tools/agents').child?.to).toBe('/tools/agents')
    expect(locate('/settings/security/pin')).toMatchObject({ entry: { id: 'settings' }, child: undefined })
    expect(locate('/devices/x').entry.id).toBe('devices')
    expect(locate('/devices?n=vps').entry.id).toBe('devices')
    expect(locate('/logs?log=audit&page=2').child?.to).toBe('/logs?log=audit')
    expect(locate('/logs?q=a').child?.to).toBe('/logs')
    expect(locate('/logs?log=nonsense').child?.to).toBe('/logs')
    expect(locate('/kanban?b=b1&c=c1')).toMatchObject({ entry: { id: 'work' }, child: { to: '/kanban' } })
    expect(locate('/kanban/harness').child?.to).toBe('/kanban/harness')
    expect(locate('/t3code').entry.id).toBe('work')
    expect(locate('/usage')).toMatchObject({ entry: { id: 'cloudflare' }, child: { to: '/usage' } })
    expect(locate('/nowhere').entry.id).toBe('hub')
  })

  it('keeps old addresses working', () => {
    expect(canonical('/tools?tab=agents')).toBe('/tools/agents')
    expect(canonical('/tools?tab=apps')).toBe('/tools')
    expect(canonical('/tools?approval=x1')).toBe('/tools?approval=x1')
    expect(canonical('/settings?tab=alerts')).toBe('/settings/notifications')
    expect(canonical('/settings/alerts')).toBe('/settings/notifications')
    expect(canonical('/settings/sources')).toBe('/settings/data/sources')
    expect(canonical('/settings/appearance')).toBe('/settings/general/appearance')
    expect(canonical('/settings/security')).toBe('/settings/security')
    expect(canonical('/settings/modules')).toBe('/settings/modules')
    expect(canonical('/settings/security/lock?s=security.lock.idle')).toBe('/settings/security/lock?s=security.lock.idle')
    expect(canonical('/settings')).toBe('/settings')
    expect(canonical('/settings?s=x')).toBe('/settings?s=x')
    expect(canonical('/pengaturan')).toBe('/settings')
    expect(canonical('/audit')).toBe('/logs?log=audit')
    expect(canonical('/tools/callback?code=a%2Fb&state=c')).toBe('/tools/callback?code=a%2Fb&state=c')
    expect(canonical('/logs?log=audit&q=a%20b')).toBe('/logs?log=audit&q=a%20b')
  })
})
