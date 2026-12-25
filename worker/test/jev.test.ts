import { afterEach, describe, expect, it } from 'vitest'
import { harness } from './harness.ts'

let h: Awaited<ReturnType<typeof harness>>
afterEach(async () => { await h?.close() })

const questions = { team: { type: 'choice', criteria: { billing: 'money', tech: 'a fault' } } }
const reply = () => Response.json({ model: 'jev-1.16.0', answers: { team: { type: 'choice', choice: 'tech', confidence: 0.62, probabilities: { tech: 0.62, billing: 0.38 } }, extra: { type: 'noul', noul: 1 } }, usage: { input_tokens: 120, output_tokens: 0 } })

async function start() {
  h = await harness({ ORBIT_JEV_KEY: 'jev-key' })
  await h.signIn()
  const sent: { url: string; body: any; auth: string }[] = []
  h.outbound.handler = (url, init) => {
    sent.push({ url, body: init?.body && JSON.parse(init.body as string), auth: (init?.headers as Record<string, string>).Authorization })
    return reply()
  }
  return sent
}
const decide = (state = 'the server is down, call 0812', q: unknown = questions) => h.call('POST', '/api/m/jev/decide', { state, questions: q })

describe('jev', () => {
  it('asks the pinned model and logs the call without the text', async () => {
    const sent = await start()
    const res = await decide()
    expect(res.status).toBe(200)
    expect(res.data.answers.team.choice).toBe('tech')
    expect(sent[0]).toMatchObject({ url: 'https://api.typesafe.ai/v1/systemone', auth: 'Bearer jev-key', body: { model: 'jev-1.16.0' } })
    const log = (await h.call('GET', '/api/m/jev/calls?low=1')).data.calls
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ caller: 'owner', feature: 'playground', outcome: 'ok', tokens_in: 120, confidence_min: 0.62 })
    expect(Object.keys(log[0].answers)).toEqual(['team'])
    for (const table of ['jev_calls', 'jev_days', 'events', 'audit']) expect(JSON.stringify((await h.db.prepare(`SELECT * FROM ${table}`).all()).results)).not.toContain('0812')
    expect((await h.call('GET', '/api/m/jev/list')).data.today).toEqual({ calls: 1, tokens: 120 })
  })

  it('refuses bad questions and stops at the daily cap', async () => {
    const sent = await start()
    expect((await decide('x', {})).status).toBe(400)
    expect((await decide('x', { a: { type: 'choice', criteria: { only: 'one' } } })).status).toBe(400)
    expect(sent).toHaveLength(0)
    await h.db.prepare("INSERT INTO jev_days VALUES ('2026-12-24','mail',500,0,0,0)").run()
    expect((await decide()).data).toEqual({ error: 'jev_cap' })
    expect(sent).toHaveLength(0)
    await h.call('POST', '/api/sources/jev/refresh')
    expect((await h.call('GET', '/api/attention')).data.map((i: { code: string }) => i.code)).toContain('jev_cap')
  })

  it('logs a refused key, cuts TypeSafe off and then does not call it', async () => {
    await start()
    let calls = 0
    h.outbound.handler = () => { calls++; return new Response('{}', { status: 401 }) }
    expect((await decide()).data).toEqual({ error: 'jev_refused' })
    expect((await decide()).data).toEqual({ error: 'jev_cut_off' })
    expect(calls).toBe(1)
    expect((await h.call('GET', '/api/m/jev/calls')).data.calls.map((c: { outcome: string }) => c.outcome)).toEqual(['jev_cut_off', 'jev_refused'])
  })

  it('is closed when the module is off', async () => {
    const sent = await start()
    await h.db.prepare("INSERT INTO modules VALUES ('jev', 0)").run()
    expect((await decide()).status).toBe(403)
    expect(sent).toHaveLength(0)
  })
})
