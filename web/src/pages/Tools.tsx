import { lazy, Suspense, useEffect, useState } from 'react'
import { send } from '../actions'
import type { PageProps } from '../App'
import { age, dateTime, number } from '../format'
import { t, skillsWords } from '../i18n'
import { useLive } from '../live'
import { connectionStatus, installed, signedOut } from '../mcp'
import { locate } from '../nav'
import Approvals from '../parts/Approvals'
import { toolRows, verdictParts } from '../parts/summaries'
import { VaultLink } from '../parts/VaultLink'
import type { Connection, NewApp, Tools as Data } from '../types'
import { Brand } from '../ui/brand'
import { Button } from '../ui/button'
import { Icon } from '../ui/icons'
import { Card, Empty, Load, PageHeader, Skeleton, Status } from '../ui/kit'
import { NavLink } from '../ui/link'
import { Segments, Treemap } from '../ui/plot'

const Accounts = lazy(() => import('../parts/Accounts'))
const Agents = lazy(() => import('../parts/Agents'))

const ApiForm = lazy(() => import('../parts/ApiForm'))
const Calls = lazy(() => import('../parts/Calls'))
const Catalogue = lazy(() => import('../parts/Catalogue'))
const ConnectionForm = lazy(() => import('../parts/ConnectionForm'))
const Machines = lazy(() => import('../parts/Machines'))
const Paste = lazy(() => import('../parts/Paste'))
const Rules = lazy(() => import('../parts/Rules'))
const SignIn = lazy(() => import('../parts/SignIn'))
const Skills = lazy(async () => (await Promise.all([import('../parts/Skills'), skillsWords()]))[0])
const ToolTable = lazy(() => import('../parts/ToolTable'))
const Views = lazy(() => import('../parts/Views'))

type Open = { edit: Connection } | { add: NewApp } | { paste: true } | { api: Connection | null } | { signIn: Connection }

/** Every app agents can reach through Orbit, like a shelf of cards. */
function Shelf({ data, go }: { data: Data; go: (to: string) => void }) {
  const apps = installed(data)
  if (!apps.length) return <Card><Empty>{t('mcp.empty')}</Empty></Card>
  return (
    <ul className="shelf">
      {apps.map((a) => {
        const states = a.accounts.map((c) => connectionStatus(c, data.machines))
        const worst = states.find((s) => s.s === 'danger') ?? states.find((s) => s.s === 'warn') ?? states.find((s) => s.s !== 'ok') ?? states[0]
        const ids = new Set(a.accounts.map((c) => c.id))
        const [one] = a.accounts
        const about = a.accounts.length > 1 ? t('mcp.accountCount', { count: a.accounts.length }) : one.machine ? t('tools.through', { name: data.machines.find((m) => m.id === one.machine)?.name ?? one.machine }) : one.name === a.name ? '' : one.name
        return (
          <li key={a.key}>
            <NavLink to={`/tools?app=${a.key}`} go={go} className="appcard">
              <span className="appline"><Brand app={a.app} name={a.name} /><strong>{a.name}</strong><Icon name="right" size={16} /></span>
              <Status s={worst.s} label={worst.label} />
              <span className="m">{t('tools.count', { count: data.tools.filter((x) => ids.has(x.connection) && x.state !== 'gone').length })}{about ? ` · ${about}` : ''}</span>
            </NavLink>
          </li>
        )
      })}
    </ul>
  )
}

function Detail({ data, wanted, open, go }: { data: Data; wanted: string; open: (o: Open) => void; go: (to: string) => void }) {
  const app = installed(data).find((a) => a.key === wanted)
  const now = Date.now()
  if (!app) return <Card><Empty>{t('mcp.noApp')}</Empty></Card>
  const known = data.catalogue.find((a) => a.id === app.app)
  const ids = new Set(app.accounts.map((c) => c.id))
  const tools = data.tools.filter((x) => ids.has(x.connection))
  return (
    <>
      <Card title={app.name} note={t('tools.connectionsNote')} actions={known && known.id !== 'orbit' && <Button type="button" className="btn small" disabled={data.connections.length >= data.max_connections} onClick={() => open({ add: known })}><Icon name="plus" size={15} />{t('mcp.addAccount')}</Button>}>
        <ul className="list">
          {app.accounts.map((c) => {
            const status = connectionStatus(c, data.machines)
            const count = tools.filter((x) => x.connection === c.id && x.state !== 'gone').length
            return (
              <li key={c.id}>
                <div className="appline"><Brand app={c.app} name={c.name} /><div>
                  <strong className="status">{c.name}<span className="m"><Status s={status.s} label={status.label} /></span></strong>
                  <p className="m">{t('tools.count', { count })} · {c.ok_at ? t('tools.read', { age: age(c.ok_at, now) }) : t('tools.neverRead')}{c.expires_at ? ` · ${t('tools.expiresOn', { date: dateTime(c.expires_at) })}` : ''}</p>
                  <p className="m">{c.machine ? t('tools.through', { name: data.machines.find((m) => m.id === c.machine)?.name ?? c.machine }) : c.app !== 'orbit' && <code>{c.url}</code>}</p>
                </div></div>
                <div className="row">
                  {signedOut(c) ? <Button type="button" className="primary small" onClick={() => open({ signIn: c })}>{t('mcp.signIn')}</Button>
                    : <Button type="button" className="btn small" disabled={!c.enabled} onClick={() => send(`/api/m/tools/connections/${c.id}/sync`, 'POST', undefined, t('tools.synced'))}><Icon name="sync" size={15} />{t('tools.sync')}</Button>}
                  <VaultLink url={c.vault_url} />
                  {c.kind === 'api' && <Button type="button" className="btn small" onClick={() => open({ api: c })}>{t('api.operations')}</Button>}
                  <Button type="button" className="btn small" onClick={() => open({ edit: c })}>{t('common.edit')}</Button>
                </div>
              </li>
            )
          })}
        </ul>
      </Card>
      {tools.length > 0 && <ToolTable tools={tools} />}
    </>
  )
}

/** What the hub does with the tools, and which accounts bring them. */
function ToolsOverview({ data }: { data: Data }) {
  const tools = data.tools.filter((x) => x.state !== 'gone')
  if (!tools.length) return null
  const accounts = toolRows(data).map((r) => ({
    id: r.id, name: r.name, value: r.parts!.reduce((n, p) => n + p.value, 0),
    note: r.parts!.filter((p) => p.value).map((p) => `${p.name}: ${number(p.value)}`).join(' · '),
  }))
  return (
    <Card title={t('skills.viz.toolsTitle')} note={t('skills.viz.toolsNote', { count: tools.length })}>
      <div className="pageviz">
        <Segments parts={verdictParts(tools)} label={t('skills.viz.toolsAria', { count: tools.length })} />
        {accounts.length > 1 && <Treemap items={accounts} label={t('skills.viz.toolsByAccount')} height={200} />}
      </div>
    </Card>
  )
}

export default function Tools({ go, url }: PageProps) {
  const q = useLive<Data>('/api/m/tools/list')
  const [open, setOpen] = useState<Open | null>(null)
  const [, setReady] = useState(0)
  useEffect(() => {
    void skillsWords().then(() => setReady((n) => n + 1))
  }, [])
  const query = new URLSearchParams(url.split('?')[1])
  const app = query.get('app')
  const { child } = locate(url)
  const tab = child!.to.split('/')[2] ?? 'apps'
  const adding = url.startsWith('/tools/add')
  const making = tab === 'agents' && query.has('new')
  const pairing = tab === 'agents' && query.has('pair')
  const full = !!q.data && q.data.connections.length >= q.data.max_connections
  const close = () => setOpen(null)
  return (
    <>
      <PageHeader title={t(adding ? 'mcp.catalogue' : making ? 'connect.new' : child!.label)} lead={t(adding ? 'mcp.leads.add' : making ? 'connect.newLead' : child!.lead!)}>
        {tab === 'agents' && !making && <Button type="button" className="btn" onClick={() => go('/tools/agents?pair=1')}><Icon name="plug" size={16} />{t('pair.title')}</Button>}
        {tab === 'agents' && !making && <Button type="button" className="primary" onClick={() => go('/tools/agents?new=1')}><Icon name="plus" size={16} />{t('connect.new')}</Button>}
        {tab === 'apps' && <Button type="button" className="btn" onClick={() => go('/tools/agents?new=1')}><Icon name="plug" size={16} />{t('mcp.connectAgent')}</Button>}
        {tab === 'apps' && !adding && <Button type="button" className="primary" onClick={() => go('/tools/add')}><Icon name="plus" size={16} />{t('mcp.addApp')}</Button>}
      </PageHeader>
      <Load q={q} rows={6}>
        {(data) => (
          <>
            <Approvals data={data} wanted={query.get('approval')} />
            {(tab === 'apps' || tab === 'accounts') && !adding && data.connections.filter((c) => c.enabled && (signedOut(c) || c.error === 'refused')).map((c) => (
              <p key={c.id} className="banner" role="status">
                <span>{t('mcp.refused', { name: c.name })}</span>{' '}
                <Button type="button" className="btn small" onClick={() => setOpen(signedOut(c) ? { signIn: c } : { edit: c })}>{t(signedOut(c) ? 'mcp.signIn' : 'common.edit')}</Button>
              </p>
            ))}
            {!data.vault && <p className="note">{t('tools.noVault')}</p>}
            {making && <div className="row"><Button type="button" className="btn small" onClick={() => go('/tools/agents')}><Icon name="left" size={15} />{t('mcp.tabs.agents')}</Button></div>}
            {(app || adding) && <div className="row"><Button type="button" className="btn small" onClick={() => go('/tools')}><Icon name="left" size={15} />{t('mcp.tabs.apps')}</Button></div>}
            <Suspense fallback={<Skeleton rows={6} />}>
              {app ? <Detail data={data} wanted={app} open={setOpen} go={go} />
                : adding ? <Catalogue data={data} full={full} onAdd={(add) => setOpen({ add })} onOpen={(id) => go(`/tools?app=${id}`)} onCustom={() => setOpen({ paste: true })} onApi={() => setOpen({ api: null })} />
                : tab === 'apps' ? <Shelf data={data} go={go} />
                : tab === 'agents' ? <Agents data={data} adding={making} pairing={pairing} go={go} />
                : tab === 'accounts' ? <Accounts data={data} onSignIn={(signIn) => setOpen({ signIn })} onEdit={(edit) => setOpen({ edit })} />
                : tab === 'tools' ? <><ToolsOverview data={data} /><Rules data={data} /><ToolTable tools={data.tools} /></>
                : tab === 'views' ? <Views data={data} onTools={() => go('/tools/tools')} />
                : tab === 'skills' ? <Skills data={data} />
                : tab === 'activity' ? <Calls data={data} />
                : <Machines data={data} />}
            </Suspense>
            {open && (
              <Suspense fallback={null}>
                {'edit' in open ? <ConnectionForm connection={open.edit} vault={data.vault} onClose={close} />
                  : 'api' in open ? <ApiForm connection={open.api ?? undefined} vault={data.vault} onClose={(added) => { close(); if (added) go(`/tools?app=${added}`) }} />
                  : 'paste' in open ? <Paste data={data} onClose={close} onAdd={(add) => setOpen({ add })} />
                  : <SignIn key={'add' in open ? open.add.url : open.signIn.id} {...('add' in open ? { app: open.add } : { connection: open.signIn })} data={data} onClose={close} />}
              </Suspense>
            )}
          </>
        )}
      </Load>
    </>
  )
}
