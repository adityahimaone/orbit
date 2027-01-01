// A new connection: who it is for and which apps it may see. Nothing is on until it is turned on.
import { useState, type FormEvent } from 'react'
import { clientOf, type ClientId } from '../agentClients'
import { api } from '../api'
import { act } from '../actions'
import { t } from '../i18n'
import { matches, PATTERN } from '../pattern'
import type { HubAgent, Tools } from '../types'
import { Button } from '../ui/button'
import { DateField } from '../ui/date'
import { SearchBox, TextArea, TextField } from '../ui/form'
import { Card, Empty } from '../ui/kit'
import { Picker } from '../ui/picker'
import { AppChecks } from './AppChecks'
import { Clients } from './Clients'

export default function NewConnection({ data, onCancel, onMade }: { data: Tools; onCancel: () => void; onMade: (agent: HubAgent, token: string) => void }) {
  const [client, setClient] = useState<ClientId>('claude-code')
  const [typed, setTyped] = useState<string | null>(null)
  const [on, setOn] = useState<ReadonlySet<string>>(new Set())
  const [query, setQuery] = useState('')
  const [only, setOnly] = useState('')
  const [direct, setDirect] = useState(false)
  const [cautious, setCautious] = useState(true)
  const [expires, setExpires] = useState('')
  const [more, setMore] = useState(false)
  const name = typed ?? clientOf(client).name
  const patterns = only.split(/\s+/).filter(Boolean)
  const bad = patterns.find((p) => !PATTERN.test(p))
  const reach = data.tools.filter((x) => on.has(x.connection) && ['allow', 'ask'].includes(x.verdict) && (!patterns.length || patterns.some((p) => matches(p, `${x.connection}/${x.name}`)))).length
  const shown = data.connections.filter((c) => c.name.toLowerCase().includes(query.trim().toLowerCase()))

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const input = { name, client, connections: [...on], only_tools: patterns, direct, cautious, enabled: true, expires_at: expires ? Date.parse(expires) / 1000 : null }
    await act(async () => {
      const made = await api<{ id: string; token: string }>('/api/m/tools/agents', 'POST', input)
      onMade({ ...input, trusted: false, confirm_destructive: false, id: made.id, browser: false, expired: false, used_at: 0, created_at: 0, calls: 0 }, made.token)
    }, t('common.saved'))
  }

  return (
    <form onSubmit={submit} className="newconnection">
      <Card title={t('connect.assistant')} note={t('connect.assistantNote')}>
        <div className="pad"><Clients value={client} onChange={setClient} /></div>
        <div className="pad formgrid">
          <TextField label={t('common.name')} value={name} onChange={setTyped} maxLength={40} required />
          <Picker label={t('agents.shape')} value={direct ? 'direct' : 'search'} onChange={(v) => setDirect(v === 'direct')} options={[['search', t('agents.shapes.search')], ['direct', t('agents.shapes.direct')]]} />
          {direct && <p className={reach > 40 ? 'note wide' : 'm wide'}>{t('agents.directNote')}</p>}
        </div>
      </Card>
      <Card title={t('connect.apps')} note={t('connect.appsNote')} actions={data.connections.length > 0 && <Button type="button" className="btn small" onClick={() => setOn(on.size === data.connections.length ? new Set() : new Set(data.connections.map((c) => c.id)))}>{t(on.size === data.connections.length ? 'connect.allOff' : 'connect.allOn')}</Button>}>
        {data.connections.length > 5 && <div className="toolbar"><SearchBox label={t('connect.search', { count: data.connections.length })} placeholder={t('connect.search', { count: data.connections.length })} value={query} onChange={setQuery} /></div>}
        {!data.connections.length ? <Empty>{t('mcp.empty')}</Empty> : !shown.length ? <Empty>{t('mcp.noApp')}</Empty> : <AppChecks shown={shown} data={data} on={on} set={setOn} />}
      </Card>
      <Card title={t('connect.limits')} actions={<Button type="button" className="btn small" aria-expanded={more} onClick={() => setMore(!more)}>{t(more ? 'connect.hide' : 'connect.show')}</Button>}>
        {more && (
          <div className="pad formgrid">
            <Picker label={t('agents.caution')} value={cautious ? 'on' : 'off'} onChange={(v) => setCautious(v === 'on')} options={[['on', t('agents.cautions.on')], ['off', t('agents.cautions.off')]]} />
            <DateField label={t('tools.expires')} value={expires} onChange={setExpires} />
            <p className="m wide">{t('agents.cautionNote')}</p>
            <div className="wide"><TextArea label={t('agents.only')} placeholder={t('agents.onlyExample')} value={only} onChange={setOnly} rows={3} /></div>
          </div>
        )}
      </Card>
      <div className="formfoot">
        <p className="m" role="status">{bad ? t('agents.badPattern', { pattern: bad }) : on.size ? `${t('connect.on', { count: on.size })} · ${t('agents.reach', { count: reach })}` : t('connect.none')}</p>
        <div className="row">
          <Button type="button" className="btn" onClick={onCancel}>{t('common.cancel')}</Button>
          <Button type="submit" className="primary" disabled={!!bad || !name.trim() || (!on.size && data.connections.length > 0)}>{t('connect.create')}</Button>
        </div>
      </div>
    </form>
  )
}
