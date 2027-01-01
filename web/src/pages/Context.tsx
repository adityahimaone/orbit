import { useState, type FormEvent } from 'react'
import { send } from '../actions'
import type { PageProps } from '../App'
import { DEFAULT_FOLDER, MAX_TEXT, starters } from '../context'
import { age } from '../format'
import { t } from '../i18n'
import { useLive } from '../live'
import { Copy } from '../parts/Copy'
import type { ContextData, ContextPack, ContextProposal, VaultView } from '../types'
import { Button } from '../ui/button'
import { TextArea, TextField } from '../ui/form'
import { Card, Confirm, Empty, Load, Modal, PageHeader, Sources, Status } from '../ui/kit'
import { NavLink } from '../ui/link'
import { Picker } from '../ui/picker'
import { toast } from '../ui/toaster'
import Memory from './context/Memory'
import { isStale } from '../vaultMap'
import Sync from './context/Sync'
import Vault from './context/Vault'

const answer = (id: string, what: 'approve' | 'reject' | 'write', body?: unknown) =>
  send(`/api/m/context/proposals/${id}/${what}`, 'POST', body, t(what === 'write' ? 'context.wrote' : 'context.done'))
const copy = (text: string) => navigator.clipboard.writeText(text).then(() => toast.success(t('context.copied')), () => toast.error(t('context.copyFailed')))

function SourceForm({ data, onDone }: { data: ContextData; onDone?: () => void }) {
  const [connection, setConnection] = useState(data.connection)
  const [folder, setFolder] = useState(data.folder || DEFAULT_FOLDER)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (await send('/api/m/context/source', 'PUT', { connection, folder }, t('context.saved'))) onDone?.()
  }
  if (!data.connections.length) return <p className="m">{t('context.noServers')}</p>
  return (
    <form onSubmit={submit}>
      <Picker label={t('context.server')} value={connection} onChange={setConnection} options={[['', t('context.none')], ...data.connections.map((c) => [c.id, c.name] as [string, string])]} />
      <TextField label={t('context.folder')} value={folder} onChange={setFolder} required />
      <div className="row end"><Button type="submit" className="primary" disabled={!connection}>{t('context.save')}</Button></div>
    </form>
  )
}

function Setup({ data, go }: { data: ContextData; go: PageProps['go'] }) {
  return (
    <Card title={t('context.setupTitle')} note={t('context.setupLead')} actions={<NavLink className="aslink btn" to="/tools/computers" go={go}>{t('context.openHub')}</NavLink>}>
      <div className="pad">
        <ol className="steps"><li>{t('context.setup1')}</li><li>{t('context.setup2')}</li><li>{t('context.setup3')}</li></ol>
        <Copy text={starters['USER.md']} label={t('context.starterUser')} />
        <Copy text={starters['PERSONA.md']} label={t('context.starterPersona')} />
        <SourceForm data={data} />
      </div>
    </Card>
  )
}

function Edit({ p, onClose }: { p: ContextProposal; onClose: () => void }) {
  const [text, setText] = useState(p.text)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (await answer(p.id, 'approve', { text })) onClose()
  }
  return (
    <Modal title={t('context.editTitle')} onClose={onClose}>
      <form onSubmit={submit}>
        <TextArea label={t('context.editText')} placeholder={t('context.editHint')} value={text} onChange={(v) => setText(v.replace(/[\r\n]+/g, ' ').slice(0, MAX_TEXT))} autoFocus rows={4} />
        <div className="row end"><Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" className="primary" disabled={text.trim().length < 3}>{t('context.approve')}</Button></div>
      </form>
    </Modal>
  )
}

function Queue({ data }: { data: ContextData }) {
  const [editing, setEditing] = useState<ContextProposal | null>(null)
  const waiting = data.proposals.filter((p) => p.state === 'open' || p.state === 'approved')
  const answered = data.proposals.filter((p) => !waiting.includes(p)).slice(0, 5)
  return (
    <Card title={t('context.queue')} note={t('context.queueNote', { count: waiting.length })}>
      {!waiting.length && !answered.length ? <Empty>{t('context.queueEmpty')}</Empty> : (
        <ul className="list">
          {waiting.map((p) => (
            <li key={p.id} className="approval">
              <div>
                <p><strong>{p.text}</strong></p>
                <p className="m">{t(`context.kind.${p.kind}`)}{p.project && ` · ${p.project}`} · {t('context.from', { agent: p.agent, age: age(p.created_at, Date.now()) })}</p>
                <p className="m">{t('context.reason', { reason: p.reason })}</p>
                {p.old_text && <p className="m">{t('context.replaces', { text: p.old_text })}</p>}
                {p.caution && <p><Status s="warn" label={t('context.caution')} /></p>}
                {p.state === 'approved' && <p><Status s="unknown" label={t('context.approved')} /></p>}
              </div>
              <div className="row end">
                <Button type="button" className="btn small danger" onClick={() => answer(p.id, 'reject')}>{t(p.state === 'open' ? 'context.reject' : 'context.discard')}</Button>
                {p.state === 'open' ? (
                  <>
                    <Button type="button" className="btn small" onClick={() => setEditing(p)}>{t('context.approveEdit')}</Button>
                    <Button type="button" className="primary small" onClick={() => answer(p.id, 'approve', {})}>{t('context.approve')}</Button>
                  </>
                ) : (
                  <>
                    <Button type="button" className="btn small" onClick={() => copy(p.line)}>{t('context.copy')}</Button>
                    {data.write === 'ready' && <Button type="button" className="primary small" onClick={() => answer(p.id, 'write')}>{t('context.write')}</Button>}
                  </>
                )}
              </div>
            </li>
          ))}
          {answered.map((p) => (
            <li key={p.id}>
              <div><p>{p.text}</p><p className="m">{p.agent} · {age(p.decided_at, Date.now())}</p></div>
              <Status s={p.state === 'written' ? 'ok' : 'off'} label={t(p.state === 'written' ? 'context.written' : 'context.rejected')} />
            </li>
          ))}
        </ul>
      )}
      {editing && <Edit p={editing} onClose={() => setEditing(null)} />}
    </Card>
  )
}

function Health() {
  const q = useLive<VaultView>('/api/m/context/vault')
  const status = q.data?.status
  if (!q.data?.available || !status) return null
  const devices = status.devices.filter((d) => d.role !== 'hub')
  const bad = devices.filter((d) => d.state === 'behind' || d.state === 'conflict' || d.state === 'never' || isStale(d, Date.now())).length
  return (
    <p className="note">
      <Status s={q.data.sources[0]?.state === 'stale' ? 'unknown' : bad || status.conflicts ? 'warn' : 'ok'} label={t('context.health', { devices: devices.length, bad, conflicts: status.conflicts })} />
    </p>
  )
}

function Readers({ data }: { data: ContextData }) {
  return (
    <Card title={t('context.readers')}>
      {!data.agents.length ? <Empty>{t('context.noReaders')}</Empty> : (
        <ul className="list">
          {data.agents.map((a) => <li key={a.name}><div><p>{a.name}</p></div><span className="m">{a.last ? t('context.lastRead', { age: age(a.last, Date.now()) }) : t('context.neverAsked')}</span></li>)}
        </ul>
      )}
    </Card>
  )
}

function Pack({ project, onClose, projects }: { project: string; projects: string[]; onClose: () => void }) {
  const [chosen, setChosen] = useState(project)
  const q = useLive<ContextPack>(`/api/m/context/pack${chosen ? `?project=${encodeURIComponent(chosen)}` : ''}`)
  return (
    <Modal title={t('context.previewTitle')} onClose={onClose} className="wideform">
      {!!projects.length && <Picker label={t('context.kind.project')} value={chosen} onChange={setChosen} options={[['', t('context.noProject')], ...projects.map((p) => [p, p] as [string, string])]} />}
      <Load q={q}>
        {({ chars, more, ...pack }) => (
          <>
            <p className="m">{t('context.packSize', { count: chars, tokens: Math.round(chars / 4) })}</p>
            {more && <p className="banner">{t('context.packCut')}</p>}
            <pre className="definition">{JSON.stringify(pack, null, 2)}</pre>
          </>
        )}
      </Load>
    </Modal>
  )
}

function Files({ data }: { data: ContextData }) {
  const [open, setOpen] = useState<ContextData['files'][number] | null>(null)
  return (
    <Card title={t('context.files')} note={data.folder}>
      {!data.files.length ? <Empty>{t('context.neverRead')}</Empty> : (
        <ul className="list">
          {data.files.map((f) => (
            <li key={f.name}>
              <div><p><code>{f.name}</code></p></div>
              <div className="row">
                <Status s={f.blocked ? 'warn' : f.found ? 'ok' : 'off'} label={f.blocked ? t(`context.${f.blocked as 'secret' | 'too_large'}`) : t(f.found ? 'context.found' : 'context.missing')} />
                {f.body && <Button type="button" className="btn small" aria-label={`${t('context.open')}: ${f.name}`} onClick={() => setOpen(f)}>{t('context.open')}</Button>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {open && <Modal title={open.name} onClose={() => setOpen(null)} className="wideform"><pre className="definition">{open.body}</pre></Modal>}
    </Card>
  )
}

function Source({ data }: { data: ContextData }) {
  const [changing, setChanging] = useState(false)
  const [removing, setRemoving] = useState(false)
  const name = data.connections.find((c) => c.id === data.connection)?.name ?? data.connection
  return (
    <Card title={t('context.source')} note={`${name} · ${data.folder}`} actions={
      <div className="row">
        <Button type="button" className="btn" onClick={() => setChanging(true)}>{t('context.change')}</Button>
        <Button type="button" className="btn danger" onClick={() => setRemoving(true)}>{t('context.disconnect')}</Button>
      </div>
    }>
      <div className="pad">
        <p className="m">{t('context.blockedNote')}</p>
      </div>
      {changing && <Modal title={t('context.source')} onClose={() => setChanging(false)}><SourceForm data={data} onDone={() => setChanging(false)} /></Modal>}
      {removing && <Confirm title={t('context.disconnect')} text={t('context.disconnectText')} action={t('context.disconnect')} onClose={() => setRemoving(false)} onYes={() => send('/api/m/context/source', 'PUT', { connection: '' }, t('context.disconnected'))} />}
    </Card>
  )
}

function Overview({ data, go }: { data: ContextData; go: PageProps['go'] }) {
  const [preview, setPreview] = useState(false)
  const projects = [...new Set(data.memories.map((m) => m.project ?? '').filter(Boolean))]
  if (!data.connection) {
    return (
      <>
        <Setup data={data} go={go} />
        {!!data.proposals.length && <Queue data={data} />}
      </>
    )
  }
  return (
    <>
      <Sources sources={data.sources} now={Date.now()} />
      {data.sources[0]?.state === 'stale' && <p className="banner">{t('context.stale')}</p>}
      {data.write !== 'ready' && <p className="note">{t(data.write === 'unsupported' ? 'context.writeUnsupported' : 'context.writeBlocked')}</p>}
      {!!data.files.length && data.files.every((f) => !f.found) && <p className="banner">{t('context.noneFound')}</p>}
      <Health />
      <Queue data={data} />
      <Readers data={data} />
      <div className="row"><Button type="button" className="btn" onClick={() => setPreview(true)} disabled={!data.sources[0]?.ok_at}>{t('context.preview')}</Button></div>
      <Files data={data} />
      <Source data={data} />
      {preview && <Pack project="" projects={projects} onClose={() => setPreview(false)} />}
    </>
  )
}

const TITLES = { '': 'nav.context', memory: 'nav.ctxMemory', vault: 'nav.ctxVault', sync: 'nav.ctxSync' } as const

function Data({ tab, go }: { tab: string; go: PageProps['go'] }) {
  const q = useLive<ContextData>('/api/m/context/list')
  return (
    <Load q={q}>
      {(data) => (
        <>
          {!data.hub && <p className="banner">{t('context.hubOff')}</p>}
          {tab !== 'memory' ? <Overview data={data} go={go} /> : data.connection ? <Memory data={data} /> : <Setup data={data} go={go} />}
        </>
      )}
    </Load>
  )
}

export default function Context(props: PageProps) {
  const part = props.url.split('?')[0].split('/')[2] ?? ''
  const tab = part in TITLES ? (part as keyof typeof TITLES) : ''
  const refresh = () => send('/api/m/context/refresh', 'POST', {}, t('context.synced'))
  return (
    <>
      <PageHeader title={t(TITLES[tab])} lead={t(`context.leads.${tab || 'overview'}`)}>
        {(tab === '' || tab === 'memory') && <Button type="button" className="btn" onClick={refresh}>{t('context.refresh')}</Button>}
      </PageHeader>
      {tab === 'vault' ? <Vault {...props} /> : tab === 'sync' ? <Sync /> : <Data tab={tab} go={props.go} />}
    </>
  )
}
