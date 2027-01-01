import { useState, type FormEvent } from 'react'
import { clientOf, clients } from '../agentClients'
import { send } from '../actions'
import { t } from '../i18n'
import { matches, PATTERN } from '../pattern'
import type { HubAgent, Tools } from '../types'
import { Button } from '../ui/button'
import { DateField } from '../ui/date'
import { TextArea, TextField } from '../ui/form'
import { Confirm, Modal } from '../ui/kit'
import { Picker } from '../ui/picker'
import { AppChecks } from './AppChecks'

const day = (at: number | null) => (at ? new Date(at * 1000).toISOString().slice(0, 10) : '')

/** Changes a connection. Its token and sign-in are on the Connect screen. */
export default function AgentForm({ agent: a, data, onClose }: { agent: HubAgent; data: Tools; onClose: () => void }) {
  const [name, setName] = useState(a.name)
  const [client, setClient] = useState<string>(clientOf(a.client).id)
  const [servers, setServers] = useState<ReadonlySet<string>>(new Set(a.connections))
  const [only, setOnly] = useState(a.only_tools.join('\n'))
  const [direct, setDirect] = useState(a.direct)
  const [cautious, setCautious] = useState(a.cautious)
  const [expires, setExpires] = useState(day(a.expires_at))
  const [enabled, setEnabled] = useState(a.enabled)
  const [removing, setRemoving] = useState(false)
  const [trusting, setTrusting] = useState(false)
  const [asks, setAsks] = useState(a.confirm_destructive)
  const patterns = only.split(/\s+/).filter(Boolean)
  const bad = patterns.find((p) => !PATTERN.test(p))
  const reach = data.tools.filter((x) => servers.has(x.connection) && ['allow', 'ask'].includes(x.verdict) && (!patterns.length || patterns.some((p) => matches(p, `${x.connection}/${x.name}`)))).length
  const base = `/api/m/tools/agents/${a.id}`
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const input = { name, client, connections: [...servers], only_tools: patterns, direct, cautious, enabled, expires_at: expires ? Date.parse(expires) / 1000 : null }
    if (await send(base, 'PUT', input)) onClose()
  }
  if (removing) return <Confirm title={t('agents.removeTitle', { name: a.name })} text={t('agents.removeText')} action={t('common.delete')} onClose={() => setRemoving(false)} onYes={async () => { if (await send(base, 'DELETE', undefined, t('agents.removed'))) onClose() }} />
  if (trusting) return <Confirm title={t('agents.trustTitle', { name: a.name })} text={t('agents.trustNote')} action={t('agents.trustGive')} onClose={() => setTrusting(false)} onYes={async () => { if (await send(`${base}/trust`, 'POST', { confirm_destructive: asks }, t('agents.trusted'))) onClose() }} />
  return (
    <Modal title={t('tools.editTitle', { name: a.name })} onClose={onClose} className="wideform">
      <form onSubmit={submit}>
        <div className="formgrid">
          <TextField label={t('common.name')} value={name} onChange={setName} maxLength={40} required autoFocus />
          <Picker label={t('connect.assistant')} value={client} onChange={setClient} options={clients.map((c) => [c.id, c.id === 'other' ? t('connect.other') : c.name] as const)} />
          <div className="field wide" role="group" aria-label={t('agents.servers')}>
            <span>{t('agents.servers')}</span>
            <AppChecks shown={data.connections} data={data} on={servers} set={setServers} />
          </div>
          <p className="m wide">{t('agents.serversNote')}</p>
          <div className="wide"><TextArea label={t('agents.only')} placeholder={t('agents.onlyExample')} value={only} onChange={setOnly} rows={3} /></div>
          <p className="m wide">{bad ? t('agents.badPattern', { pattern: bad }) : t('agents.reach', { count: reach })}</p>
          <Picker label={t('agents.shape')} value={direct ? 'direct' : 'search'} onChange={(v) => setDirect(v === 'direct')} options={[['search', t('agents.shapes.search')], ['direct', t('agents.shapes.direct')]]} />
          <DateField label={t('tools.expires')} value={expires} onChange={setExpires} />
          {direct && <p className={reach > 40 ? 'note wide' : 'm wide'}>{t('agents.directNote')}</p>}
          <Picker label={t('agents.caution')} value={cautious ? 'on' : 'off'} onChange={(v) => setCautious(v === 'on')} options={[['on', t('agents.cautions.on')], ['off', t('agents.cautions.off')]]} />
          <Picker label={t('agents.access')} value={enabled ? 'on' : 'off'} onChange={(v) => setEnabled(v === 'on')} options={[['on', t('tools.on')], ['off', t('tools.off')]]} />
          <p className="m wide">{t('agents.cautionNote')}</p>
          <Picker label={t('agents.trustAsk')} value={asks ? 'on' : 'off'} onChange={(v) => setAsks(v === 'on')} options={[['off', t('agents.trustAsks.off')], ['on', t('agents.trustAsks.on')]]} />
          <div className="field" role="group" aria-label={t('agents.trust')}>
            <span>{t('agents.trust')}</span>
            {a.trusted
              ? <Button type="button" className="btn danger" onClick={async () => { if (await send(`${base}/trust`, 'DELETE', undefined, t('agents.untrusted'))) onClose() }}>{t('agents.trustTake')}</Button>
              : <Button type="button" className="btn" onClick={() => setTrusting(true)}>{t('agents.trustGive')}</Button>}
          </div>
          <p className="m wide">{t('agents.trustNote')}</p>
        </div>
        <div className="row end">
          <Button type="button" className="btn danger" onClick={() => setRemoving(true)}>{t('common.delete')}</Button>
          <Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" className="primary" disabled={!!bad}>{t('common.save')}</Button>
        </div>
      </form>
    </Modal>
  )
}
