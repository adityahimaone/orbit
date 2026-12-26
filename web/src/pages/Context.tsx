import { useState, type FormEvent } from 'react'
import { send } from '../actions'
import type { PageProps } from '../App'
import { DEFAULT_FOLDER, MAX_TEXT, search, starters, type Entry } from '../context'
import { age } from '../format'
import { t } from '../i18n'
import { useLive } from '../live'
import { Copy } from '../parts/Copy'
import type { ContextData, ContextProposal } from '../types'
import { Button } from '../ui/button'
import { SearchBox, TextArea, TextField } from '../ui/form'
import { Card, Confirm, Empty, Load, Modal, PageHeader, Sources, Status } from '../ui/kit'
import { NavLink } from '../ui/link'
import { Picker } from '../ui/picker'
import { toast } from '../ui/toaster'

const PAGE = 30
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

function Memories({ data }: { data: ContextData }) {
  const [query, setQuery] = useState('')
  const [shown, setShown] = useState(PAGE)
  const all = data.memories.map((m): Entry => ({ ...m, project: m.project ?? '', meta: m.from ?? '' }))
  const hits = search(all, query, all.length)
  return (
    <Card title={t('context.memories')} note={t('context.memoriesNote', { count: all.length })}>
      {!all.length ? <Empty>{t('context.noMemories')}</Empty> : (
        <>
          <div className="pad"><SearchBox label={t('context.search')} placeholder={t('context.searchHint')} value={query} onChange={(v) => { setQuery(v); setShown(PAGE) }} /></div>
          <ul className="list">
            {hits.slice(0, shown).map((m) => (
              <li key={`${m.kind}:${m.id}`}>
                <div>
                  <p>{m.text}</p>
                  <p className="m">{t(`context.kind.${m.kind}`)}{m.project && ` · ${m.project}`}{m.meta && ` · ${m.meta}`}{m.pinned && ` · ${t('context.pinned')}`}</p>
                </div>
              </li>
            ))}
          </ul>
          {!hits.length && <Empty>{t('context.noMatch')}</Empty>}
          {hits.length > shown && <div className="pad"><Button type="button" className="btn" onClick={() => setShown(shown + PAGE)}>{t('context.more')}</Button></div>}
        </>
      )}
    </Card>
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
        <p className="m">{data.agents.length ? `${t('context.readers')}: ${data.agents.join(', ')}` : t('context.noReaders')}</p>
        <p className="m">{t('context.blockedNote')}</p>
      </div>
      {changing && <Modal title={t('context.source')} onClose={() => setChanging(false)}><SourceForm data={data} onDone={() => setChanging(false)} /></Modal>}
      {removing && <Confirm title={t('context.disconnect')} text={t('context.disconnectText')} action={t('context.disconnect')} onClose={() => setRemoving(false)} onYes={() => send('/api/m/context/source', 'PUT', { connection: '' }, t('context.disconnected'))} />}
    </Card>
  )
}

export default function Context({ go }: PageProps) {
  const q = useLive<ContextData>('/api/m/context/list')
  return (
    <>
      <PageHeader title={t('nav.context')} lead={t('context.lead')}>
        {!!q.data?.connection && <Button type="button" className="btn" onClick={() => send('/api/sources/context/refresh', 'POST', undefined, t('context.synced'))}>{t('context.syncNow')}</Button>}
      </PageHeader>
      <Load q={q}>
        {(data) => (
          <>
            {!data.hub && <p className="banner">{t('context.hubOff')}</p>}
            {!data.connection ? (
              <>
                <Setup data={data} go={go} />
                {!!data.proposals.length && <Queue data={data} />}
              </>
            ) : (
              <>
                <Sources sources={data.sources} now={Date.now()} />
                {data.sources[0]?.state === 'stale' && <p className="banner">{t('context.stale')}</p>}
                {data.write !== 'ready' && <p className="note">{t(data.write === 'unsupported' ? 'context.writeUnsupported' : 'context.writeBlocked')}</p>}
                {!!data.files.length && data.files.every((f) => !f.found) && <p className="banner">{t('context.noneFound')}</p>}
                <Queue data={data} />
                <Memories data={data} />
                <Files data={data} />
                <Source data={data} />
              </>
            )}
          </>
        )}
      </Load>
    </>
  )
}
