import { useState, type FormEvent } from 'react'
import { api } from '../api'
import { act, send } from '../actions'
import { t } from '../i18n'
import { matches, PATTERN } from '../pattern'
import type { HubAgent, Tools } from '../types'
import { Button } from '../ui/button'
import { Check } from '../ui/checkbox'
import { DateField } from '../ui/date'
import { TextArea, TextField } from '../ui/form'
import { Confirm, Modal } from '../ui/kit'
import { Picker } from '../ui/picker'
import { Copy } from './Copy'

const day = (at: number | null) => (at ? new Date(at * 1000).toISOString().slice(0, 10) : '')

const VARIABLE = 'ORBIT_MCP_TOKEN'

const address = (id: string) => `${location.origin}/mcp/${id}`
const plain = (id: string) => `claude mcp add --transport http --scope user orbit ${address(id)}`

/** The variables stay as names: Claude Code fills them in, so no secret ends up in its settings file. */
const command = (id: string) => `${plain(id)} \\
  --header 'Authorization: Bearer \${${VARIABLE}}' \\
  --header 'CF-Access-Client-Id: \${ORBIT_MCP_ACCESS_ID}' \\
  --header 'CF-Access-Client-Secret: \${ORBIT_MCP_ACCESS_SECRET}'`

/** Adds an agent, or edits one. Its token is on screen once, right after it is made. */
export default function AgentForm({ agent: a, data: { connections, tools }, onClose }: { agent: HubAgent | null; data: Tools; onClose: () => void }) {
  const [name, setName] = useState(a?.name ?? 'Claude Code')
  const [servers, setServers] = useState<ReadonlySet<string>>(new Set(a?.connections ?? connections.map((c) => c.id)))
  const [only, setOnly] = useState((a?.only_tools ?? []).join('\n'))
  const [direct, setDirect] = useState(a?.direct ?? false)
  const [cautious, setCautious] = useState(a?.cautious ?? true)
  const [expires, setExpires] = useState(day(a?.expires_at ?? null))
  const [enabled, setEnabled] = useState(a?.enabled ?? true)
  const [asking, setAsking] = useState<'remove' | 'token' | 'browser' | null>(null)
  const [made, setMade] = useState<{ id: string; token?: string } | null>(null)
  const patterns = only.split(/\s+/).filter(Boolean)
  const bad = patterns.find((p) => !PATTERN.test(p))
  const reach = tools.filter((x) => servers.has(x.connection) && ['allow', 'ask'].includes(x.verdict) && (!patterns.length || patterns.some((p) => matches(p, `${x.connection}/${x.name}`)))).length
  const base = '/api/m/tools/agents'
  const make = (path: string, body?: unknown) => act(async () => setMade(await api<{ id: string; token?: string }>(path, 'POST', body)), t('common.saved'))
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const input = { name, connections: [...servers], only_tools: patterns, direct, cautious, enabled, expires_at: expires ? Date.parse(expires) / 1000 : null }
    if (!a) await make(base, input)
    else if (await send(`${base}/${a.id}`, 'PUT', input)) onClose()
  }
  if (made && !made.token) {
    return (
      <Modal title={t('agents.tokenTitle')} onClose={onClose} className="wideform">
        <p>{t('agents.browserMade')}</p>
        <Copy label={t('agents.address')} text={address(made.id)} />
        <Copy label={t('agents.command')} text={plain(made.id)} />
        <div className="row end"><Button type="button" className="primary" onClick={onClose}>{t('agents.done')}</Button></div>
      </Modal>
    )
  }
  if (made?.token) {
    return (
      <Modal title={t('agents.tokenTitle')} onClose={onClose} className="wideform">
        <p>{t('agents.tokenOnce')}</p>
        <Copy label={VARIABLE} text={made.token} />
        <p className="m">{t('agents.accessNote')}</p>
        <Copy label={t('agents.command')} text={command(made.id)} />
        <div className="row end"><Button type="button" className="primary" onClick={onClose}>{t('agents.done')}</Button></div>
      </Modal>
    )
  }
  if (a && asking === 'remove') return <Confirm title={t('agents.removeTitle', { name: a.name })} text={t('agents.removeText')} action={t('common.delete')} onClose={() => setAsking(null)} onYes={async () => { if (await send(`${base}/${a.id}`, 'DELETE', undefined, t('agents.removed'))) onClose() }} />
  if (a && asking === 'token') return <Confirm title={t('agents.newTokenTitle', { name: a.name })} text={t('agents.newTokenText')} action={t('agents.newToken')} onClose={() => setAsking(null)} onYes={() => make(`${base}/${a.id}/token`)} />
  if (a && asking === 'browser') return <Confirm title={t('agents.browserTitle', { name: a.name })} text={t('agents.browserText')} action={t('agents.browser')} safe onClose={() => setAsking(null)} onYes={() => make(`${base}/${a.id}/browser`)} />
  return (
    <Modal title={a ? t('tools.editTitle', { name: a.name }) : t('agents.add')} onClose={onClose} className="wideform">
      <form onSubmit={submit}>
        <div className="formgrid">
          <TextField label={t('common.name')} value={name} onChange={setName} maxLength={40} required autoFocus />
          <DateField label={t('tools.expires')} value={expires} onChange={setExpires} />
          <div className="field wide" role="group" aria-label={t('agents.servers')}>
            <span>{t('agents.servers')}</span>
            <div className="checks">
              {connections.map((c) => (
                <div key={c.id} className="row"><Check label={c.name} checked={servers.has(c.id)} onChange={(on) => { const next = new Set(servers); if (on) next.add(c.id); else next.delete(c.id); setServers(next) }} />{c.name}</div>
              ))}
            </div>
          </div>
          <p className="m wide">{t('agents.serversNote')}</p>
          <div className="wide"><TextArea label={t('agents.only')} placeholder={t('agents.onlyExample')} value={only} onChange={setOnly} rows={3} /></div>
          <p className="m wide">{bad ? t('agents.badPattern', { pattern: bad }) : t('agents.reach', { count: reach })}</p>
          <Picker label={t('agents.shape')} value={direct ? 'direct' : 'search'} onChange={(v) => setDirect(v === 'direct')} options={[['search', t('agents.shapes.search')], ['direct', t('agents.shapes.direct')]]} />
          {direct && <p className={reach > 40 ? 'note wide' : 'm wide'}>{t('agents.directNote')}</p>}
          <Picker label={t('agents.caution')} value={cautious ? 'on' : 'off'} onChange={(v) => setCautious(v === 'on')} options={[['on', t('agents.cautions.on')], ['off', t('agents.cautions.off')]]} />
          <p className="m wide">{t('agents.cautionNote')}</p>
          {a && <Picker label={t('agents.access')} value={enabled ? 'on' : 'off'} onChange={(v) => setEnabled(v === 'on')} options={[['on', t('tools.on')], ['off', t('tools.off')]]} />}
        </div>
        <div className="row end">
          {a && <Button type="button" className="btn danger" onClick={() => setAsking('remove')}>{t('common.delete')}</Button>}
          {a && !a.browser && <Button type="button" className="btn" onClick={() => setAsking('browser')}>{t('agents.browser')}</Button>}
          {a && <Button type="button" className="btn" onClick={() => setAsking('token')}>{t('agents.newToken')}</Button>}
          <Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" className="primary" disabled={!!bad}>{t('common.save')}</Button>
        </div>
      </form>
    </Modal>
  )
}
