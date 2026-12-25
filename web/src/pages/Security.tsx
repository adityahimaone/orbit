import { type FormEvent, useState } from 'react'
import { act, send } from '../actions'
import { api } from '../api'
import type { PageProps } from '../App'
import { age, date } from '../format'
import { t, tx } from '../i18n'
import { useLive } from '../live'
import type { Finding, SecurityData } from '../types'
import { Button } from '../ui/button'
import { Option } from '../ui/checkbox'
import { SearchBox, TextField } from '../ui/form'
import { Card, Confirm, Empty, Load, Modal, PageHeader, Segmented, Status } from '../ui/kit'
import { ExtLink, NavLink } from '../ui/link'
import { Picker } from '../ui/picker'
import { Columns } from '../ui/plot'

const M = '/api/m/security'
const MARK = { now: 'danger', week: 'warn', later: 'unknown' } as const
const title = (f: Pick<Finding, 'title'>) => tx(`security.codes.${f.title}`, f.title)
const checkName = (id: string) => tx(`security.check.${id}`, id)
/** The first word is the code; what follows says what it was about. */
const why = (error: string) => { const [code, ...rest] = error.split(' '); return [tx(`security.error.${code}`, code), ...rest].join(' ') }
const lasted = (seconds: number) => (seconds < 86400 ? t('security.under') : t('security.days', { count: Math.round(seconds / 86400) }))
const where = (f: Finding) => [f.target === 'orbit' ? 'Orbit' : f.target, f.package, f.location].filter(Boolean).join(' · ')

function Mute({ finding, onClose }: { finding: Finding; onClose: () => void }) {
  const [reason, setReason] = useState('')
  const [days, setDays] = useState<'7' | '30' | '90'>('30')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (await send(`${M}/findings/${finding.fp}/mute`, 'POST', { reason, days: Number(days) }, t('security.mute.done'))) onClose()
  }
  return (
    <Modal title={t('security.mute.title')} onClose={onClose}>
      <p className="m">{title(finding)} · {where(finding)}</p>
      <form onSubmit={submit}>
        <TextField label={t('security.mute.reason')} value={reason} onChange={setReason} required autoFocus />
        <Picker label={t('security.mute.for')} value={days} onChange={setDays} options={[['7', t('security.mute.d7')], ['30', t('security.mute.d30')], ['90', t('security.mute.d90')]]} />
        <div className="row end"><Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" className="primary" disabled={!reason.trim()}>{t('security.mute.do')}</Button></div>
      </form>
    </Modal>
  )
}

function Detail({ finding: f, go, onClose, onMute }: { finding: Finding; go: PageProps['go']; onClose: () => void; onMute: () => void }) {
  const boards = useLive<{ boards: { id: string; name: string; archived_at: number }[] }>('/api/m/kanban/list')
  const open = boards.data?.boards.filter((b) => !b.archived_at) ?? []
  const [board, setBoard] = useState('')
  const picked = board || open[0]?.id || ''
  const facts = [
    ['target', f.target === 'orbit' ? 'Orbit' : f.target], ['package', f.package], ['where', f.location], [f.package ? 'fix' : 'how', f.fix], ['advisory', [f.advisory, f.cve].filter(Boolean).join(' · ')],
    ['score', f.epss === null ? '' : `${Math.max(1, Math.round(f.epss * 100))}%`], ['why', t(`security.rule.${f.rule}`)], ['first', date(new Date(f.first_seen * 1000).toISOString().slice(0, 10))],
  ] as const
  const link = f.advisory.startsWith('GHSA-') ? `https://github.com/advisories/${f.advisory}` : f.advisory ? `https://osv.dev/vulnerability/${f.advisory}` : ''
  return (
    <Modal title={title(f)} onClose={onClose}>
      <dl className="facts">
        {facts.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt className="m">{t(`security.detail.${k}`)}</dt><dd>{v}</dd></div>)}
      </dl>
      <p className="row">
        {link && <ExtLink className="btn small" href={link}>{t('security.detail.see')}</ExtLink>}
        {f.target_kind === 'repo' && <ExtLink className="btn small" href={`https://github.com/${f.target}`}>{t('security.detail.repo')}</ExtLink>}
        {f.target_kind === 'host' && <NavLink className="btn small" to="/devices" go={go}>{t('security.detail.device')}</NavLink>}
      </p>
      {f.card_id
        ? <p className="row"><NavLink className="btn small" to="/kanban" go={go}>{t('security.card.open')}</NavLink></p>
        : open.length
          ? <div className="row"><Picker label={t('security.card.board')} value={picked} onChange={setBoard} options={open.map((b) => [b.id, b.name] as const)} /><Button type="button" className="btn" onClick={async () => { if (await send(`${M}/findings/${f.fp}/card`, 'POST', { board: picked }, t('security.card.made'))) onClose() }}>{t('security.card.do')}</Button></div>
          : <p className="m">{t('security.card.none')}</p>}
      <div className="row end"><Button type="button" className="btn" onClick={onClose}>{t('common.close')}</Button><Button type="button" className="primary" onClick={onMute}>{t('security.mute.do')}</Button></div>
    </Modal>
  )
}

function Summary({ data, go }: { data: SecurityData; go: PageProps['go'] }) {
  const fresh = data.coverage.filter((c) => c.fresh).length
  return (
    <Card title={t(`security.verdict.${data.verdict}`)} note={t(`security.why.${data.verdict}`)}
      actions={<NavLink className="btn small" to="/security/checks" go={go}>{t('security.seeChecks')}</NavLink>}>
      <div className="pageviz">
        <p className="row">
          <Status s={data.verdict === 'clear' ? 'ok' : data.verdict === 'exposed' ? 'danger' : 'unknown'} label={t(`security.verdict.${data.verdict}`)} />
          {(['now', 'week', 'later'] as const).map((k) => <span key={k} className="chip">{t(`security.tier.${k}`)} <strong>{data.counts[k]}</strong></span>)}
        </p>
        <p className="m">{t('security.fresh', { fresh, all: data.coverage.length })}{data.median_fix !== null && ` · ${t('security.median', { time: lasted(data.median_fix) })}`}</p>
        {data.days.length > 1 && <Columns label={t('security.trend')} height={120} columns={data.days.map((d) => ({ id: d.day, label: d.day.slice(5), parts: [
          { id: 'now', name: t('security.tier.now'), value: d.now, color: 'var(--dng)' },
          { id: 'week', name: t('security.tier.week'), value: d.week, color: 'var(--wrn)' },
          { id: 'later', name: t('security.tier.later'), value: d.later, color: 'var(--ch-muted)' },
        ] }))} />}
      </div>
    </Card>
  )
}

function Inbox({ data, go }: { data: SecurityData; go: PageProps['go'] }) {
  const [tier, setTier] = useState<'all' | 'now' | 'week' | 'later'>('all')
  const [detail, setDetail] = useState<Finding | null>(null)
  const [muting, setMuting] = useState<Finding | null>(null)
  const list = data.findings.filter((f) => tier === 'all' || f.tier === tier)
  return (
    <>
      <Summary data={data} go={go} />
      <Card title={t('security.inbox')} note={t('security.inboxNote', { count: data.total })}
        actions={<Segmented label={t('security.kinds')} value={tier} onChange={setTier} options={[['all', t('security.all')], ['now', t('security.tier.now')], ['week', t('security.tier.week')], ['later', t('security.tier.later')]]} />}>
        {!list.length && <Empty>{t('security.empty')}</Empty>}
        <ul className="list">
          {list.map((f) => (
            <li key={f.fp}>
              <div>
                <p><Status s={MARK[f.tier]} label={title(f)} /></p>
                <p className="m">{t(`security.tier.${f.tier}`)} · {t(`security.kind.${f.kind}`)} · {where(f)}{f.fix && ` · ${t(f.package ? 'security.detail.fix' : 'security.detail.how')}: ${f.fix}`}</p>
              </div>
              <Button type="button" className="btn small" onClick={() => setDetail(f)}>{t('security.detail.open')}</Button>
            </li>
          ))}
        </ul>
        {data.total > data.findings.length && <p className="empty m">{t('security.more', { count: data.total - data.findings.length })}</p>}
      </Card>
      {!!data.muted.length && (
        <Card title={t('security.muted')}>
          <ul className="list">
            {data.muted.map((f) => (
              <li key={f.fp}>
                <div><p>{title(f)}</p><p className="m">{where(f)} · {f.muted!.reason} · {t('security.mute.until', { date: date(new Date(f.muted!.until * 1000).toISOString().slice(0, 10)) })}</p></div>
                <Button type="button" className="btn small" onClick={() => send(`${M}/findings/${f.fp}/mute`, 'DELETE')}>{t('security.mute.undo')}</Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card title={t('security.fixed')}>
        {!data.fixed.length && <Empty>{t('security.fixedNone')}</Empty>}
        <ul className="list">
          {data.fixed.map((f, i) => <li key={i}><div><p><Status s="ok" label={title(f)} /></p><p className="m">{f.target}{f.package && ` · ${f.package}`} · {age(f.resolved_at, Date.now())}</p></div></li>)}
        </ul>
      </Card>
      {detail && !muting && <Detail finding={detail} go={go} onClose={() => setDetail(null)} onMute={() => setMuting(detail)} />}
      {muting && <Mute finding={muting} onClose={() => { setMuting(null); setDetail(null) }} />}
    </>
  )
}

type Found = { packages: { target: string; name: string; version: string; scope: string }[]; findings: Finding[] }

function Affected({ data }: { data: SecurityData }) {
  const [q, setQ] = useState('')
  const [found, setFound] = useState<Found | null>(null)
  const search = async (e: FormEvent) => {
    e.preventDefault()
    setFound(q.trim().length < 2 ? null : await api<Found>(`${M}/packages?q=${encodeURIComponent(q.trim())}`).catch(() => null))
  }
  return (
    <Card title={t('security.packages')} note={t('security.packagesNote')}>
      <form className="filters" onSubmit={search}><SearchBox label={t('security.search')} placeholder={t('security.searchHint')} value={q} onChange={setQ} /></form>
      {found && !found.packages.length && !found.findings.length && <Empty>{t('security.nothing')}</Empty>}
      {found && (
        <ul className="list">
          {found.findings.map((f) => <li key={f.fp}><div><p><Status s={MARK[f.tier]} label={title(f)} /></p><p className="m">{where(f)}</p></div></li>)}
          {found.packages.map((p) => <li key={`${p.target}/${p.name}/${p.version}`}><div><p>{p.name} {p.version}</p><p className="m">{p.target}{p.scope === 'development' && ` · ${p.scope}`}</p></div></li>)}
        </ul>
      )}
      {!found && <p className="empty m">{data.inventory.length ? data.inventory.map((i) => `${i.target}: ${t('security.scannedCount', { count: i.n })}`).join(' · ') : t('security.noScan')}</p>}
    </Card>
  )
}

function Checks({ data }: { data: SecurityData }) {
  const now = Date.now()
  const checks = [...data.coverage].sort((a, b) => Number(a.fresh) - Number(b.fresh) || a.check.localeCompare(b.check))
  return (
    <>
      <Card title={t('security.coverage')} note={t('security.coverageNote')}>
        <ul className="list">
          {checks.map((c) => (
            <li key={`${c.check}/${c.target}`}>
              <div>
                <p><Status s={c.fresh ? 'ok' : 'unknown'} label={`${checkName(c.check)}${c.target === '*' || c.target === 'orbit' ? '' : ` · ${c.target}`}`} /></p>
                <p className="m">{c.ok_at ? t('security.last', { age: age(c.ok_at, now) }) : t('security.neverOk')}{c.error && ` · ${why(c.error)}`}</p>
              </div>
              <span className="chip">{t(c.fresh ? 'security.ok' : c.ok_at ? 'security.stale' : 'security.notRun')}</span>
            </li>
          ))}
        </ul>
        <p className="empty m">{t('security.scanner')}</p>
      </Card>
      <Affected data={data} />
      {!!data.targets.length && (
        <Card title={t('security.exposure')} note={t('security.exposureNote')}>
          <ul className="list">
            {data.targets.map((g) => (
              <li key={g.name}>
                <div><p>{g.name}</p></div>
                <Picker hideLabel label={`${t('security.exposure')}: ${g.name}`} value={g.exposure} onChange={(exposure) => send(`${M}/targets`, 'PUT', { name: g.name, exposure })}
                  options={(['public', 'tailnet', 'local'] as const).map((v) => [v, t(`security.exposures.${v}`)] as const)} />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  )
}

const PLAYBOOKS = {
  token: ['revoke', 'rotate', 'record', 'history', 'check'],
  laptop: ['emergency', 'passkey', 'tailscale', 'machine', 'sessions', 'rotate'],
  server: ['emergency', 'network', 'link', 'rotate', 'rebuild', 'restore'],
} as const

function Playbooks({ data }: { data: SecurityData }) {
  const [name, setName] = useState('')
  const [place, setPlace] = useState('')
  const [label, setLabel] = useState('')
  const [made, setMade] = useState('')
  const [dropSecret, setDropSecret] = useState<{ id: number; name: string } | null>(null)
  const [dropWire, setDropWire] = useState('')
  const done = new Set(data.steps.map((s) => `${s.playbook}/${s.step}`))
  const now = Date.now()
  const add = async (e: FormEvent) => {
    e.preventDefault()
    if (await send(`${M}/secrets`, 'POST', { name, place })) { setName(''); setPlace('') }
  }
  const make = async (e: FormEvent) => {
    e.preventDefault()
    // The token comes back once, so this one does not go through `send`.
    let token = ''
    if (await act(async () => { token = (await api<{ token: string }>(`${M}/tripwires`, 'POST', { label })).token })) { setMade(token); setLabel('') }
  }
  return (
    <>
      {(Object.keys(PLAYBOOKS) as (keyof typeof PLAYBOOKS)[]).map((book) => {
        const steps = PLAYBOOKS[book]
        const count = steps.filter((s) => done.has(`${book}/${s}`)).length
        return (
          <Card key={book} title={t(`security.play.${book}.title`)} note={t('security.play.steps', { done: count, all: steps.length })}
            actions={count ? <Button type="button" className="btn small" onClick={() => send(`${M}/playbooks/${book}`, 'DELETE')}>{t('security.play.restart')}</Button> : undefined}>
            <ul className="list">
              {steps.map((step) => (
                <li key={step}>
                  <Option label={tx(`security.play.${book}.${step}`, step)} checked={done.has(`${book}/${step}`)} onChange={(v) => send(`${M}/playbooks/${book}/${step}`, 'POST', { done: v })}>
                    {tx(`security.play.${book}.${step}`, step)}
                  </Option>
                </li>
              ))}
            </ul>
          </Card>
        )
      })}
      <Card title={t('security.secrets.title')} note={t('security.secrets.note')}>
        {!data.secrets.length && <Empty>{t('security.secrets.empty')}</Empty>}
        <ul className="list">
          {data.secrets.map((s) => {
            const out = s.exposed_at > s.rotated_at
            return (
              <li key={s.id}>
                <div>
                  <p><Status s={out ? 'danger' : 'ok'} label={s.name} /></p>
                  <p className="m">{s.place}{out ? ` · ${t('security.secrets.out')}` : s.rotated_at ? ` · ${t('security.secrets.rotatedOn', { date: date(new Date(s.rotated_at * 1000).toISOString().slice(0, 10)) })}` : ''}</p>
                </div>
                <div className="row">
                  {out
                    ? <Button type="button" className="btn small" onClick={() => send(`${M}/secrets/${s.id}/rotated`, 'POST')}>{t('security.secrets.rotated')}</Button>
                    : <Button type="button" className="btn small" onClick={() => send(`${M}/secrets/${s.id}/exposed`, 'POST')}>{t('security.secrets.leaked')}</Button>}
                  <Button type="button" className="btn small danger" onClick={() => setDropSecret(s)}>{t('security.secrets.remove')}</Button>
                </div>
              </li>
            )
          })}
        </ul>
        <form className="filters" onSubmit={add}>
          <TextField label={t('security.secrets.name')} value={name} onChange={setName} required />
          <TextField label={t('security.secrets.place')} value={place} onChange={setPlace} required />
          <Button type="submit" className="btn" disabled={!name.trim() || !place.trim()}>{t('security.secrets.add')}</Button>
        </form>
      </Card>
      <Card title={t('security.wire.title')} note={t('security.wire.note')}>
        <ul className="list">
          {data.tripwires.map((w) => (
            <li key={w.id}>
              <div><p><Status s={w.hit_at ? 'danger' : 'ok'} label={w.label} /></p><p className="m">{w.hit_at ? t('security.wire.hit', { age: age(w.hit_at, now) }) : t('security.wire.never')}</p></div>
              <Button type="button" className="btn small danger" onClick={() => setDropWire(w.id)}>{t('security.wire.remove')}</Button>
            </li>
          ))}
        </ul>
        <form className="filters" onSubmit={make}>
          <TextField label={t('security.wire.label')} value={label} onChange={setLabel} required />
          <Button type="submit" className="btn" disabled={!label.trim()}>{t('security.wire.make')}</Button>
        </form>
        {made && <p className="empty"><code>{made}</code><br /><span className="m">{t('security.wire.once')}</span></p>}
      </Card>
      {dropSecret && <Confirm title={t('security.secrets.removeTitle', { name: dropSecret.name })} text={t('security.secrets.removeText')} action={t('security.secrets.remove')} onClose={() => setDropSecret(null)} onYes={() => send(`${M}/secrets/${dropSecret.id}`, 'DELETE')} />}
      {dropWire && <Confirm title={t('security.wire.removeTitle')} text={t('security.wire.removeText')} action={t('security.wire.remove')} onClose={() => setDropWire('')} onYes={() => send(`${M}/tripwires/${dropWire}`, 'DELETE')} />}
    </>
  )
}

export default function Security({ url, go }: PageProps) {
  const q = useLive<SecurityData>(`${M}/list`)
  const tab = url.split('?')[0].split('/')[2]
  const page = tab === 'checks' || tab === 'playbooks' ? tab : ''
  return (
    <>
      <PageHeader title={page ? t(`security.${page === 'checks' ? 'coverage' : 'play.title'}`) : t('nav.security')} lead={page ? t(`security.leads.${page}`) : t('security.lead')}>
        {page !== 'playbooks' && <Button type="button" className="btn" onClick={() => send(`${M}/scan`, 'POST', undefined, t('security.asked'))}>{t('security.scan')}</Button>}
      </PageHeader>
      <Load q={q}>
        {(data) => page === 'checks' ? <Checks data={data} /> : page === 'playbooks' ? <Playbooks data={data} /> : <Inbox data={data} go={go} />}
      </Load>
    </>
  )
}
