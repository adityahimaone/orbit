import { useState, type FormEvent } from 'react'
import { act, send } from '../actions'
import { api } from '../api'
import type { PageProps } from '../App'
import { age, date, dateTime, type Mark, today } from '../format'
import { t } from '../i18n'
import { useLive } from '../live'
import { type Companies, type Company, type CompanyDetail, type Content, type Item, keyOf, type Next, type OfficePlugin, type PluginId, pluginIds, plugins, type Reason, type Section, troubleOf, upNext } from '../office'
import { OfficeSetup } from '../parts/OfficeSetup'
import { Brand } from '../ui/brand'
import { Button } from '../ui/button'
import { TextField } from '../ui/form'
import { Icon } from '../ui/icons'
import { Card, Confirm, Empty, Load, Modal, PageHeader, Status } from '../ui/kit'
import { ExtLink, NavLink } from '../ui/link'

/** How fresh a plugin is, in words and a shape. */
function Freshness({ p }: { p: OfficePlugin }) {
  if (p.state === 'waiting') return <Status s={p.error ? 'warn' : 'off'} label={t('office.waiting')} />
  return <Status s={p.state === 'live' ? (p.error ? 'warn' : 'ok') : 'unknown'} label={t(`office.${p.state}`, { age: age(p.ok_at, Date.now()) })} />
}

const counted = (p: OfficePlugin) => plugins[p.kind].sections.filter((s) => p.counts[s as Section]).map((s) => `${t(`office.section.${s}`)} ${p.counts[s as Section]}`).join(' · ')

function CompanyForm({ company, onClose, onMade }: { company?: Company; onClose: () => void; onMade?: (id: number) => void }) {
  const [name, setName] = useState(company?.name ?? '')
  const [note, setNote] = useState(company?.note ?? '')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    let id = 0
    const ok = company
      ? await send(`/api/m/office/companies/${company.id}`, 'PUT', { name, note })
      : await act(async () => { id = (await api<{ id: number }>('/api/m/office/companies', 'POST', { name, note })).id })
    if (!ok) return
    onClose()
    if (id) onMade?.(id)
  }
  return (
    <Modal title={t(company ? 'office.editTitle' : 'office.addTitle')} onClose={onClose}>
      <form onSubmit={submit}>
        <TextField label={t('common.name')} value={name} onChange={setName} required maxLength={60} autoFocus />
        <TextField label={t('office.note')} value={note} onChange={setNote} maxLength={200} hint={t('office.noteHint')} />
        <div className="row end"><Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" className="primary" disabled={!name.trim()}>{t('common.save')}</Button></div>
      </form>
    </Modal>
  )
}

function PluginForm({ company, kind, link: old, onClose }: { company: number; kind: PluginId; link: string; onClose: () => void }) {
  const [link, setLink] = useState(old)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (await send(`/api/m/office/companies/${company}/plugins/${kind}`, 'PUT', { link })) onClose()
  }
  return (
    <Modal title={t('office.plugTitle', { name: plugins[kind].name })} onClose={onClose}>
      <form onSubmit={submit}>
        <TextField label={t('office.link')} value={link} onChange={setLink} hint={t(`office.linkHint.${kind}`)} inputMode="url" autoFocus />
        <div className="row end"><Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" className="primary">{t('common.save')}</Button></div>
      </form>
    </Modal>
  )
}

const SHOWN = 6

/** The words of an item, or the reason why there are none. */
const Title = ({ i, content }: { i: Item; content: Content }) => <p>{i.title ?? <span className="m">{t(`office.noTitle.${content}`)}</span>}</p>

export function Lines({ section, items, content, onRead }: { section: Section; items: Item[]; content: Content; onRead: (i: Item) => void }) {
  const [all, setAll] = useState(false)
  return (
    <>
      <h3 className="worksec">{t(`office.section.${section}`)} <span className="m">{items.length}</span></h3>
      <ul className="list work">
        {(all ? items : items.slice(0, SHOWN)).map((i, k) => (
          <li key={`${i.project}:${i.ref}:${i.at ?? ''}:${k}`}>
            <div>
              <Title i={i} content={content} />
              {i.lead && <p className="m lead">{i.lead}</p>}
              <p className="m"><code>{i.ref}</code>{i.project && ` · ${i.project}`}{i.status && ` · ${i.status}`}{i.due && ` · ${t('office.due', { date: date(i.due) })}`}</p>
            </div>
            <div className="row">
              {i.lead && <Button type="button" className="btn small" aria-label={`${t('office.read')}: ${i.ref}`} onClick={() => onRead(i)}>{t('office.read')}</Button>}
              {i.url && <ExtLink className="aslink btn small" href={i.url}>{t('office.open')}</ExtLink>}
            </div>
          </li>
        ))}
      </ul>
      {items.length > SHOWN && <p className="pad"><Button type="button" className="btn small" aria-expanded={all} onClick={() => setAll(!all)}>{all ? t('office.less') : t('office.more', { count: items.length - SHOWN })}</Button></p>}
    </>
  )
}

function Description({ company, kind, item, onClose }: { company: number; kind: PluginId; item: Item; onClose: () => void }) {
  const q = useLive<{ text: string }>(`/api/m/office/companies/${company}/plugins/${kind}/text?key=${encodeURIComponent(keyOf(item))}`)
  return (
    <Modal title={item.title ?? item.ref} onClose={onClose} note={item.ref}>
      <Load q={q}>{({ text }) => <p className="cardtext">{text}</p>}</Load>
      {item.url && <div className="row end"><ExtLink className="aslink btn" href={item.url}>{t('office.openIn', { name: plugins[kind].name })}</ExtLink></div>}
    </Modal>
  )
}

/** Whether titles and descriptions may leave the owner's computer, why they do or do not, and the switch. */
export function Words({ p, company, onUpdate }: { p: OfficePlugin; company: number; onUpdate: () => void }) {
  const [asking, setAsking] = useState(false)
  const name = plugins[p.kind].name
  const path = `/api/m/office/companies/${company}/plugins/${p.kind}/content`
  const off = p.content === 'off'
  return (
    <div className="note words">
      <div role="status">
        <p><Icon name={off ? 'lock' : 'check'} size={14} /><strong>{t(`office.words.${p.content}`)}</strong></p>
        <p className="m">{t(`office.wordsWhy.${p.content}`, { name, date: dateTime(p.content_at) })}</p>
      </div>
      <div className="row">
        {p.content === 'old' && <Button type="button" className="primary small" onClick={onUpdate}>{t('office.update')}</Button>}
        <Button type="button" className={off ? 'primary small' : 'btn small'} onClick={() => setAsking(true)}>{t(off ? 'office.allow' : 'office.stop')}</Button>
      </div>
      {asking && (off
        ? <Confirm safe title={t('office.allowTitle', { name })} text={t('office.allowText')} action={t('office.allowYes')} onClose={() => setAsking(false)} onYes={() => send(path, 'PUT', {}, t('office.allowed'))} />
        : <Confirm title={t('office.stopTitle', { name })} text={t('office.stopText')} action={t('office.stop')} onClose={() => setAsking(false)} onYes={() => send(path, 'DELETE', undefined, t('office.stopped'))} />)}
    </div>
  )
}

function Plugin({ p, company, items, onEdit, onRemove, onConnect }: { p: OfficePlugin; company: Company; items: Item[]; onEdit: () => void; onRemove: () => void; onConnect: () => void }) {
  const [reading, setReading] = useState<Item | null>(null)
  const name = plugins[p.kind].name
  const filled = (plugins[p.kind].sections as readonly Section[]).map((s) => [s, items.filter((i) => i.section === s)] as const).filter(([, list]) => list.length)
  const trouble = troubleOf(p, company.seen_at, Date.now() / 1000)
  return (
    <Card title={name} note={<Freshness p={p} />} actions={(
      <div className="row">
        {p.link && <ExtLink className="aslink btn small" href={p.link}>{t('office.open')}</ExtLink>}
        <Button type="button" className="btn small" onClick={onEdit}>{t('common.edit')}</Button>
        <Button type="button" className="btn small danger" onClick={onRemove}>{t('office.remove')}</Button>
      </div>
    )}>
      <div className="pad workstate">
        {p.error && <p className="banner" role="alert">{t(`office.error.${p.error as 'auth_failed'}`)}</p>}
        {trouble && (
          <div className="note">
            <p>{t(`office.trouble.${trouble}`, { name, age: age(company.seen_at, Date.now()) })}</p>
            {(trouble === 'new' || trouble === 'no_setup' || trouble === 'away') && <Button type="button" className={trouble === 'away' ? 'btn small' : 'primary small'} onClick={onConnect}>{t('office.connect')}</Button>}
          </div>
        )}
        <Words p={p} company={company.id} onUpdate={onConnect} />
        {p.more && <p className="m">{t('office.cut', { count: items.length })}</p>}
      </div>
      {p.state !== 'waiting' && (!filled.length ? <Empty>{t('office.none')}</Empty> : filled.map(([s, list]) => <Lines key={s} section={s} items={list} content={p.content} onRead={setReading} />))}
      {reading && <Description company={company.id} kind={p.kind} item={reading} onClose={() => setReading(null)} />}
    </Card>
  )
}

const urgent: Record<Reason, Mark> = { overdue: 'danger', due: 'warn', review: 'unknown', todo: 'unknown' }

/** What waits for the owner, from every tool together. `from` names the company where there are more. */
function UpNext({ lines }: { lines: (Next & { content: Content; from?: string })[] }) {
  const [all, setAll] = useState(false)
  if (!lines.length) return null
  return (
    <Card title={t('office.next')} note={t('office.nextNote')}>
      <ul className="list work">
        {(all ? lines : lines.slice(0, SHOWN)).map(({ kind, item: i, reason, content, from }, k) => (
          <li key={`${from}:${kind}:${i.section}:${i.project}:${i.ref}:${k}`}>
            <div>
              <Title i={i} content={content} />
              <p className="m"><Brand name={plugins[kind].name} mark /><code>{i.ref}</code>{[i.project, from, i.due && t('office.due', { date: date(i.due) })].filter(Boolean).map((v) => ` · ${v}`)}</p>
            </div>
            <div className="row">
              <Status s={urgent[reason]} label={t(`office.reason.${reason}`)} />
              {i.url && <ExtLink className="aslink btn small" href={i.url}>{t('office.open')}</ExtLink>}
            </div>
          </li>
        ))}
      </ul>
      {lines.length > SHOWN && <p className="pad"><Button type="button" className="btn small" aria-expanded={all} onClick={() => setAll(!all)}>{all ? t('office.less') : t('office.more', { count: lines.length - SHOWN })}</Button></p>}
    </Card>
  )
}

const contentIn = (c: Company, kind: PluginId) => c.plugins.find((p) => p.kind === kind)?.content ?? 'off'

function Detail({ id, go }: { id: string; go: PageProps['go'] }) {
  const q = useLive<CompanyDetail>(`/api/m/office/companies/${id}`)
  const [editing, setEditing] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [plug, setPlug] = useState<PluginId | null>(null)
  const [unplug, setUnplug] = useState<PluginId | null>(null)
  const [connecting, setConnecting] = useState(false)
  return (
    <>
      <p><NavLink to="/office" go={go} className="aslink btn small"><Icon name="left" size={14} />{t('office.back')}</NavLink></p>
      <Load q={q}>
        {({ company, items }) => (
          <>
            <PageHeader title={company.name} lead={company.note || undefined}>
              {pluginIds.filter((k) => !company.plugins.some((p) => p.kind === k)).map((k) => <Button key={k} type="button" className="primary" onClick={() => setPlug(k)}><Icon name="plus" size={16} />{t('office.plug', { name: plugins[k].name })}</Button>)}
              {!!company.plugins.length && <Button type="button" className="btn" onClick={() => setConnecting(true)}>{t(company.seen_at ? 'office.connector' : 'office.connect')}</Button>}
              <Button type="button" className="btn" onClick={() => setEditing(true)}>{t('common.edit')}</Button>
              <Button type="button" className="btn danger" onClick={() => setRemoving(true)}>{t('common.delete')}</Button>
            </PageHeader>
            {!company.plugins.length && <Card><Empty>{t('office.noPlugins')}</Empty></Card>}
            <UpNext lines={upNext(items, today()).map((n) => ({ ...n, content: contentIn(company, n.kind) }))} />
            {company.plugins.map((p) => <Plugin key={p.kind} p={p} company={company} items={items[p.kind] ?? []} onEdit={() => setPlug(p.kind)} onRemove={() => setUnplug(p.kind)} onConnect={() => setConnecting(true)} />)}
            {editing && <CompanyForm company={company} onClose={() => setEditing(false)} />}
            {plug && <PluginForm company={company.id} kind={plug} link={company.plugins.find((p) => p.kind === plug)?.link ?? ''} onClose={() => setPlug(null)} />}
            {connecting && <OfficeSetup company={company} onClose={() => setConnecting(false)} />}
            {unplug && <Confirm title={t('office.unplugTitle', { name: plugins[unplug].name })} text={t('office.unplugText')} action={t('office.remove')} onClose={() => setUnplug(null)} onYes={() => send(`/api/m/office/companies/${company.id}/plugins/${unplug}`, 'DELETE', undefined, t('office.unplugged'))} />}
            {removing && <Confirm title={t('office.removeTitle', { name: company.name })} text={t('office.removeText')} action={t('common.delete')} onClose={() => setRemoving(false)} onYes={async () => { if (await send(`/api/m/office/companies/${company.id}`, 'DELETE', undefined, t('office.removed'))) go('/office') }} />}
          </>
        )}
      </Load>
    </>
  )
}

/** The Worker does not know the owner's day, so what is late is decided here. */
const waiting = (companies: Companies['companies']) => companies.flatMap((c) => {
  const items: Partial<Record<PluginId, Item[]>> = {}
  for (const n of c.next) (items[n.kind] ??= []).push(n.item)
  return upNext(items, today()).map((n) => ({ ...n, content: contentIn(c, n.kind), from: companies.length > 1 ? c.name : undefined }))
})

function All({ go }: { go: PageProps['go'] }) {
  const q = useLive<Companies>('/api/m/office/list')
  const [adding, setAdding] = useState(false)
  return (
    <>
      <PageHeader title={t('nav.office')} lead={t('office.lead')}>
        <Button type="button" className="primary" onClick={() => setAdding(true)}><Icon name="plus" size={16} />{t('office.add')}</Button>
      </PageHeader>
      <Load q={q}>
        {({ companies }) => (!companies.length ? <Card><Empty>{t('office.empty')}</Empty></Card> : (
          <>
          <UpNext lines={waiting(companies)} />
          <ul className="shelf">
            {companies.map((c) => (
              <li key={c.id}>
                <Card title={c.name} note={c.note || undefined} actions={<NavLink to={`/office/${c.id}`} go={go} className="aslink btn small" aria-label={`${t('office.open')}: ${c.name}`}>{t('office.open')}</NavLink>}>
                  {!c.plugins.length ? <Empty>{t('office.noPlugins')}</Empty> : (
                    <ul className="list">
                      {c.plugins.map((p) => (
                        <li key={p.kind}>
                          <div>
                            <p><Brand name={plugins[p.kind].name} mark /><strong>{plugins[p.kind].name}</strong></p>
                            <p className="m">{counted(p) || (p.state === 'waiting' ? '—' : t('office.none'))}</p>
                          </div>
                          <Freshness p={p} />
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              </li>
            ))}
          </ul>
          </>
        ))}
      </Load>
      {adding && <CompanyForm onClose={() => setAdding(false)} onMade={(id) => go(`/office/${id}`)} />}
    </>
  )
}

export default function Office({ go, url }: PageProps) {
  const id = url.split('?')[0].split('/')[2]
  return id && /^\d+$/.test(id) ? <Detail key={id} id={id} go={go} /> : <All go={go} />
}
