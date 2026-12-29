import { useState, type FormEvent } from 'react'
import { act, send } from '../actions'
import { api } from '../api'
import type { PageProps } from '../App'
import { age, date } from '../format'
import { t } from '../i18n'
import { useLive } from '../live'
import { type Companies, type Company, type CompanyDetail, type Item, type OfficePlugin, type PluginId, pluginIds, plugins, type Section } from '../office'
import { OfficeSetup } from '../parts/OfficeSetup'
import { Brand } from '../ui/brand'
import { Button } from '../ui/button'
import { TextField } from '../ui/form'
import { Icon } from '../ui/icons'
import { Card, Confirm, Empty, Load, Modal, PageHeader, Status } from '../ui/kit'
import { ExtLink, NavLink } from '../ui/link'

/** How fresh a plugin is, in words and a shape. */
function Freshness({ p }: { p: OfficePlugin }) {
  if (p.state === 'waiting') return <Status s="off" label={t('office.waiting')} />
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
        <TextField label={t('office.link')} value={link} onChange={setLink} hint={t('office.linkHint')} inputMode="url" autoFocus />
        <div className="row end"><Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" className="primary">{t('common.save')}</Button></div>
      </form>
    </Modal>
  )
}

const SHOWN = 6

function Lines({ section, items }: { section: Section; items: Item[] }) {
  const [all, setAll] = useState(false)
  return (
    <>
      <h3 className="worksec">{t(`office.section.${section}`)} <span className="m">{items.length}</span></h3>
      <ul className="list">
        {(all ? items : items.slice(0, SHOWN)).map((i, k) => (
          <li key={`${i.project}:${i.ref}:${i.at ?? ''}:${k}`}>
            <div>
              <p>{i.title ?? <span className="m">{t('office.noTitle')}</span>}</p>
              <p className="m"><code>{i.ref}</code>{i.project && ` · ${i.project}`}{i.status && ` · ${i.status}`}{i.due && ` · ${t('office.due', { date: date(i.due) })}`}</p>
            </div>
            {i.url && <ExtLink className="aslink btn small" href={i.url}>{t('office.open')}</ExtLink>}
          </li>
        ))}
      </ul>
      {items.length > SHOWN && <p className="pad"><Button type="button" className="btn small" aria-expanded={all} onClick={() => setAll(!all)}>{all ? t('office.less') : t('office.more', { count: items.length - SHOWN })}</Button></p>}
    </>
  )
}

function Plugin({ p, items, onEdit, onRemove, onSetup }: { p: OfficePlugin; items: Item[]; onEdit: () => void; onRemove: () => void; onSetup: () => void }) {
  const name = plugins[p.kind].name
  const filled = (plugins[p.kind].sections as readonly Section[]).map((s) => [s, items.filter((i) => i.section === s)] as const).filter(([, list]) => list.length)
  return (
    <Card title={name} note={<Freshness p={p} />} actions={(
      <div className="row">
        {p.link && <ExtLink className="aslink btn small" href={p.link}>{t('office.open')}</ExtLink>}
        <Button type="button" className="btn small" onClick={onSetup}>{t('office.setup')}</Button>
        <Button type="button" className="btn small" onClick={onEdit}>{t('common.edit')}</Button>
        <Button type="button" className="btn small danger" onClick={onRemove}>{t('office.remove')}</Button>
      </div>
    )}>
      {p.error && <p className="banner" role="alert">{t(`office.error.${p.error as 'auth_failed'}`)}</p>}
      {p.more && <p className="pad m">{t('office.cut', { count: items.length })}</p>}
      {p.state === 'waiting' ? <Empty>{t('office.waiting')}</Empty> : !filled.length ? <Empty>{t('office.none')}</Empty> : filled.map(([s, list]) => <Lines key={s} section={s} items={list} />)}
    </Card>
  )
}

function Detail({ id, go }: { id: string; go: PageProps['go'] }) {
  const q = useLive<CompanyDetail>(`/api/m/office/companies/${id}`)
  const [editing, setEditing] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [plug, setPlug] = useState<PluginId | null>(null)
  const [unplug, setUnplug] = useState<PluginId | null>(null)
  const [setup, setSetup] = useState<PluginId | null>(null)
  return (
    <>
      <p><NavLink to="/office" go={go} className="aslink btn small"><Icon name="left" size={14} />{t('office.back')}</NavLink></p>
      <Load q={q}>
        {({ company, items }) => (
          <>
            <PageHeader title={company.name} lead={company.note || undefined}>
              {pluginIds.filter((k) => !company.plugins.some((p) => p.kind === k)).map((k) => <Button key={k} type="button" className="primary" onClick={() => setPlug(k)}><Icon name="plus" size={16} />{t('office.plug', { name: plugins[k].name })}</Button>)}
              <Button type="button" className="btn" onClick={() => setEditing(true)}>{t('common.edit')}</Button>
              <Button type="button" className="btn danger" onClick={() => setRemoving(true)}>{t('common.delete')}</Button>
            </PageHeader>
            {!company.plugins.length && <Card><Empty>{t('office.noPlugins')}</Empty></Card>}
            {company.plugins.map((p) => <Plugin key={p.kind} p={p} items={items[p.kind] ?? []} onEdit={() => setPlug(p.kind)} onRemove={() => setUnplug(p.kind)} onSetup={() => setSetup(p.kind)} />)}
            {editing && <CompanyForm company={company} onClose={() => setEditing(false)} />}
            {plug && <PluginForm company={company.id} kind={plug} link={company.plugins.find((p) => p.kind === plug)?.link ?? ''} onClose={() => setPlug(null)} />}
            {setup && <OfficeSetup slug={company.slug} kind={setup} link={company.plugins.find((p) => p.kind === setup)?.link ?? ''} onClose={() => setSetup(null)} />}
            {unplug && <Confirm title={t('office.unplugTitle', { name: plugins[unplug].name })} text={t('office.unplugText')} action={t('office.remove')} onClose={() => setUnplug(null)} onYes={() => send(`/api/m/office/companies/${company.id}/plugins/${unplug}`, 'DELETE', undefined, t('office.unplugged'))} />}
            {removing && <Confirm title={t('office.removeTitle', { name: company.name })} text={t('office.removeText')} action={t('common.delete')} onClose={() => setRemoving(false)} onYes={async () => { if (await send(`/api/m/office/companies/${company.id}`, 'DELETE', undefined, t('office.removed'))) go('/office') }} />}
          </>
        )}
      </Load>
    </>
  )
}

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
