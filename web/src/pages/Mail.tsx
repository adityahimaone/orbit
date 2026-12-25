import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { send, toast } from '../actions'
import { api } from '../api'
import type { PageProps } from '../App'
import { age, dateTime, number, visible, type Mark } from '../format'
import { t, tx } from '../i18n'
import { useLive } from '../live'
import type { KanbanBoards, Mail as Item, MailAccount, MailBody, MailCategory, MailLevel, MailRule, MailView } from '../types'
import { Brand } from '../ui/brand'
import { Button } from '../ui/button'
import { Option } from '../ui/checkbox'
import { SearchBox, TextField } from '../ui/form'
import { Card, Confirm, Empty, Load, PageHeader, Segmented, Status } from '../ui/kit'
import { NavLink } from '../ui/link'
import { Picker } from '../ui/picker'
import { SidePanel } from '../ui/sheet'
import * as Table from '../ui/table'
import { Legend, type RowPart, Rows, Treemap } from '../ui/plot'

const LEVELS: MailLevel[] = ['urgent', 'important', 'normal', 'low']
const CATEGORIES: MailCategory[] = ['security', 'money', 'dev', 'personal', 'newsletter', 'promotion', 'social', 'other']
const MARK: Record<MailLevel, Mark> = { urgent: 'danger', important: 'warn', normal: 'ok', low: 'off' }
const levelName = (l: string) => tx(`mail.level.${l}`, l)
const categoryName = (c: string) => tx(`mail.category.${c}`, c)
const levelOptions = () => LEVELS.map((l) => [l, levelName(l)] as const)
const categoryOptions = () => CATEGORIES.map((c) => [c, categoryName(c)] as const)
const sender = (from: string) => visible(from.replace(/\s*<[^>]*>\s*$/, '') || from)
const address = (from: string) => (/<([^<>]+)>/.exec(from)?.[1] ?? from).trim().toLowerCase()
const key = (m: Item) => `${m.account}/${m.thread}`
const why = (m: Item) => {
  const [kind, name] = m.reason.split(':')
  if (kind === 'rule') return t('mail.why.rule', { rule: m.rule ?? '' })
  if (kind === 'builtin') return t('mail.why.builtin', { name: tx(`mail.builtin.${name}`, name) })
  if (kind === 'jev') return t('mail.why.jev', { pct: Math.round((m.confidence ?? 0) * 100) })
  return t(kind === 'manual' ? 'mail.why.manual' : 'mail.why.none')
}
const narrow = () => typeof matchMedia === 'function' && matchMedia('(max-width:1100px)').matches

/** Work mail says so wherever it appears. */
function Account({ account }: { account?: MailAccount }) {
  if (!account) return null
  return <span className={`chip ${account.kind === 'work' ? 'warn' : ''}`}>{account.kind === 'work' ? `${t('mail.account.work')} · ${account.name}` : account.name}</span>
}

/** Says why the list may be old or empty, per mailbox. */
function States({ d, go }: { d: MailView; go: PageProps['go'] }) {
  const [now] = useState(Date.now)
  return (
    <ul className="sources">
      {d.accounts.map((a) => (
        <li key={a.id}>
          <Status s={a.missing.length || a.error ? 'warn' : a.stale ? 'unknown' : 'ok'} label={a.name} />{' '}
          <span className="m">
            {a.missing.length ? <>{t('mail.state.missing', { name: a.name, tools: a.missing.join(', ') })} <NavLink to="/tools/tools" go={go}>{t('mail.state.approve')}</NavLink></>
              : !a.synced_at ? t('mail.state.never')
                : a.stale ? t('mail.state.stale', { age: age(a.synced_at, now) })
                  : t('mail.state.synced', { age: age(a.synced_at, now) })}
            {a.error && !a.missing.length && ` ${tx(`errors.${a.error}`, a.error)}`}
          </span>
          <Button type="button" className="btn small" onClick={() => send(`/api/m/mail/accounts/${a.id}/sync`, 'POST')}>{t('mail.state.syncNow')}</Button>
        </li>
      ))}
    </ul>
  )
}

function CardAdder({ mail }: { mail: Item }) {
  const q = useLive<KanbanBoards>('/api/m/kanban/list')
  const [board, setBoard] = useState('')
  const open = q.data?.boards.filter((b) => !b.archived_at) ?? []
  if (!open.length) return null
  const chosen = board || open[0].id
  return (
    <div className="row">
      <Picker label={t('mail.board')} hideLabel value={chosen} options={open.map((b) => [b.id, b.name] as const)} onChange={setBoard} />
      <Button type="button" className="btn small" onClick={() => send(`/api/m/kanban/boards/${chosen}/cards`, 'POST', { title: mail.subject.slice(0, 200) }, t('mail.cardAdded'))}>{t('mail.toCard')}</Button>
    </div>
  )
}

function Reader({ mail, account, go, offer, setOffer }: { mail: Item; account?: MailAccount; go: PageProps['go']; offer: boolean; setOffer: (v: boolean) => void }) {
  const q = useLive<MailBody>(`/api/m/mail/thread/${key(mail)}`)
  const path = `/api/m/mail/thread/${key(mail)}`
  const domain = address(mail.from).split('@')[1]
  const set = async (change: { level?: string; category?: string }) => { if (await send(path, 'PUT', change)) setOffer(true) }
  const rule = async (field: 'from' | 'domain', value: string) => {
    if (await send('/api/m/mail/rules', 'POST', { field, op: 'is', value, category: mail.category, level: mail.level })) setOffer(false)
  }
  return (
    <div className="pad reader">
      <p><strong>{visible(mail.subject)}</strong></p>
      <p className="m">{visible(mail.from)} · {dateTime(mail.at)}<Account account={account} /></p>
      <p className="m">{why(mail)}{mail.facts.length > 0 && ` · ${mail.facts.join(' · ')}`}</p>
      <div className="row" data-pick="level">
        <Picker label={t('mail.level.label')} value={mail.level} options={levelOptions()} onChange={(level) => set({ level })} />
        <span data-pick="category"><Picker label={t('mail.category.label')} value={mail.category} options={categoryOptions()} onChange={(category) => set({ category })} /></span>
      </div>
      {offer && domain && (
        <div className="row">
          <Button type="button" className="btn small" onClick={() => rule('from', address(mail.from))}>{t('mail.alwaysSender')}</Button>
          <Button type="button" className="btn small" onClick={() => rule('domain', domain)}>{t('mail.alwaysDomain', { domain })}</Button>
        </div>
      )}
      <div className="row">
        <Button type="button" className="btn small" onClick={() => send(path, 'PUT', { done: !mail.done })}>{t(mail.done ? 'mail.reopen' : 'mail.done')}</Button>
        <span className="m">{t('mail.doneHint')}</span>
      </div>
      {/* Suggestions only. Work mail has none: its words must not be copied into other pages. */}
      {account?.kind === 'personal' && (
        <div className="row">
          {mail.due && <NavLink className="btn small" go={go} to={`/renewal?${new URLSearchParams({ add: mail.subject.slice(0, 100), due: mail.due })}`}>{t('mail.toRenewal')}</NavLink>}
          <CardAdder mail={mail} />
        </div>
      )}
      <Load q={q}>
        {({ messages }) => (
          <>
            {messages.map((m, i) => (
              <article key={i}>
                <p className="m">{visible(m.from)} · {m.date ? dateTime(m.date) : ''}{m.to.length > 0 && ` · ${t('mail.to', { to: visible(m.to.join(', ')) })}`}</p>
                <pre className="mailbody">{visible(m.body)}</pre>
                {m.cut && <p className="m">{t('mail.truncated')}</p>}
              </article>
            ))}
            <p className="m">{t('mail.link')}</p>
          </>
        )}
      </Load>
    </div>
  )
}

function Inbox({ d, go }: { d: MailView; go: PageProps['go'] }) {
  const [box, setBox] = useState<'all' | MailLevel | 'review' | 'done'>('all')
  const [account, setAccount] = useState('')
  const [category, setCategory] = useState('')
  const [selected, setSelected] = useState('')
  const [reading, setReading] = useState('')
  const [offer, setOffer] = useState(false)
  const query = new URLSearchParams({ box, ...(account && { account }), ...(category && { category }) })
  const q = useLive<{ mails: Item[]; more: boolean }>(`/api/m/mail/threads?${query}`)
  const [find, setFind] = useState('')
  // Looks through what is loaded: subject and sender.
  const matching = (list: Item[]) => list.filter((m) => `${m.subject} ${m.from}`.toLowerCase().includes(find.trim().toLowerCase()))
  const mails = matching(q.data?.mails ?? [])
  const current = mails.find((m) => key(m) === selected) ?? mails[0]
  const read = mails.find((m) => key(m) === reading)
  const accounts = new Map(d.accounts.map((a) => [a.id, a]))
  const open = (m: Item) => { setSelected(key(m)); setReading(key(m)); setOffer(false) }

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (e.metaKey || e.ctrlKey || e.altKey || el.closest('input,textarea,[role=dialog],[role=listbox],[role=combobox]') || !current) return
      const i = mails.indexOf(current)
      const move = (to: number) => {
        const next = mails[Math.min(mails.length - 1, Math.max(0, to))]
        setSelected(key(next))
        if (reading && !narrow()) { setReading(key(next)); setOffer(false) }
      }
      const pick = (what: 'level' | 'category') => {
        if (!read) open(current)
        // The reader may only appear with this render.
        requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-pick=${what}] button`)?.focus())
      }
      if (e.key === 'j') move(i + 1)
      else if (e.key === 'k') move(i - 1)
      else if (e.key === 'Enter' && !el.closest('button,a')) open(current)
      else if (e.key === 'e') void send(`/api/m/mail/thread/${key(current)}`, 'PUT', { done: !current.done })
      else if (e.key === 'l') pick('level')
      else if (e.key === 'c') pick('category')
      else return
      e.preventDefault()
    }
    addEventListener('keydown', on)
    return () => removeEventListener('keydown', on)
  })

  if (!d.accounts.length) return <Card><Empty>{t('mail.none')} <NavLink to="/mail/accounts" go={go}>{t('mail.setup')}</NavLink></Empty></Card>
  const reader = read && <Reader key={reading} mail={read} account={accounts.get(read.account)} go={go} offer={offer} setOffer={setOffer} />
  return (
    <>
      <States d={d} go={go} />
      <div className="mailbar">
        <Segmented label={t('mail.box.label')} value={box} onChange={setBox} options={[['all', t('mail.box.all')] as const, ...levelOptions(), ['review', t('mail.box.review')] as const, ['done', t('mail.box.done')] as const]} />
        <SearchBox label={t('mail.search')} placeholder={t('mail.search')} value={find} onChange={setFind} />
        <Picker hideLabel label={t('mail.account.label')} value={account} onChange={setAccount} options={[['', t('mail.account.all')], ...d.accounts.map((a) => [a.id, a.kind === 'work' ? `${a.name} (${t('mail.account.work')})` : a.name] as const)]} />
        <Picker hideLabel label={t('mail.category.label')} value={category} onChange={setCategory} options={[['', t('mail.category.all')], ...categoryOptions()]} />
      </div>
      <div className="master">
        <Card title={t('nav.mail')} quiet>
          <Load q={q}>
            {({ mails: loaded, more }) => (
              <>
                {!matching(loaded).length && <Empty>{t(find ? 'mail.noMatch' : 'mail.empty')}</Empty>}
                <ul className="list mails">
                  {matching(loaded).map((m) => (
                    <li key={key(m)} className={m === current ? 'picked' : undefined}>
                      <Button type="button" className="mailrow" aria-current={m === current || undefined} onClick={() => open(m)}>
                        <span className="row">
                          <Status s={MARK[m.level]} label={levelName(m.level)} />
                          <span className={m.unread ? 'who unread' : 'who'}>{sender(m.from)}</span>
                          {m.unread && <span className="sr">{t('mail.unread')}</span>}
                          <span className="m when">{dateTime(m.at)}</span>
                        </span>
                        <span className="subject">{visible(m.subject)}</span>
                        <span className="row m">
                          {categoryName(m.category)} · {why(m)}
                          {m.review && <span className="chip warn">{t('mail.check')}</span>}
                          <Account account={accounts.get(m.account)} />
                        </span>
                      </Button>
                    </li>
                  ))}
                </ul>
                {more && <p className="m pad">{t('mail.more')}</p>}
              </>
            )}
          </Load>
        </Card>
        {!narrow() && <div><Card title={read ? visible(read.subject).slice(0, 80) : t('mail.select')} quiet>{reader || <Empty>{t('mail.select')}</Empty>}</Card></div>}
      </div>
      {narrow() && reader && <SidePanel title={sender(read!.from)} onClose={() => setReading('')}>{reader}</SidePanel>}
      <p className="m">{t('mail.keys')} {t('mail.keep', { days: d.keep_days })}</p>
    </>
  )
}

function Digest({ d, go }: { d: MailView; go: PageProps['go'] }) {
  const accounts = new Map(d.accounts.map((a) => [a.id, a]))
  const { counts, top } = d.digest
  // Totals by level do not read as "good", so normal mail has the colour of the group and not green.
  const levels = (of: typeof counts): RowPart[] => ([['urgent', 'var(--dng)', 'danger'], ['important', 'var(--wrn)', 'warn'], ['normal', 'var(--g1)', undefined], ['low', 'var(--ch-muted)', undefined]] as const)
    .map(([id, color, mark]) => ({ id, name: levelName(id), value: of.filter((c) => c.level === id).reduce((n, c) => n + c.n, 0), color, mark }))
  const categories = CATEGORIES
    .map((id) => {
      const own = counts.filter((c) => c.category === id)
      return { id, name: categoryName(id), own, value: own.reduce((n, c) => n + c.n, 0), note: d.accounts.map((a) => [a.name, own.filter((c) => c.account === a.id).reduce((n, c) => n + c.n, 0)] as const).filter(([, n]) => n).map(([name, n]) => `${name}: ${number(n)}`).join(' · ') }
    })
    .filter((c) => c.value > 0)
    .sort((a, b) => b.value - a.value)

  return (
    <>
      <States d={d} go={go} />
      {categories.length > 0 && (
        <Card title={t('mail.digest.vizTitle')} note={t('mail.digest.title')}>
          <div className="pageviz">
            <div className="pageviz-grid">
              <div className="pageviz-pane">
                <p className="m">{t('mail.digest.byCategory')}</p>
                <Treemap items={categories} label={t('mail.digest.mapAria')} height={240} />
              </div>
              <div className="pageviz-pane">
                <p className="m">{t('mail.digest.byCategoryLevel')}</p>
                <Rows rows={categories.map((c) => ({ id: c.id, name: c.name, text: number(c.value), parts: levels(c.own) }))} label={t('mail.digest.barAria')} mode="flow" />
                <Legend parts={levels(counts)} />
              </div>
            </div>
          </div>
        </Card>
      )}
      <Card title={t('mail.digest.top')} note={t('mail.digest.title')}>
        {!top.length && <Empty>{t('mail.digest.nothing')}</Empty>}
        <ul className="list">
          {top.map((m) => (
            <li key={key(m)}>
              <div>
                <Status s={MARK[m.level]} label={`${sender(m.from)}: ${visible(m.subject)}`} />
                <p className="m">{dateTime(m.at)} · {categoryName(m.category)}{m.facts.length > 0 && ` · ${m.facts.join(' · ')}`}<Account account={accounts.get(m.account)} /></p>
              </div>
            </li>
          ))}
        </ul>
      </Card>
      {d.accounts.map((a) => {
        const rows = counts.filter((c) => c.account === a.id)
        const sum = (f: (c: (typeof rows)[number]) => boolean, of: 'n' | 'unread' = 'n') => rows.filter(f).reduce((n, c) => n + c[of], 0)
        return (
          <Card key={a.id} title={a.kind === 'work' ? `${a.name} (${t('mail.account.work')})` : a.name} note={t('mail.digest.review', { count: sum((c) => !!c.review) })}>
            {rows.length ? (
              <Table.Table label={t('mail.digest.counts')}>
                <Table.Head columns={[t('mail.category.label'), { text: t('mail.digest.mails'), num: true }, { text: t('mail.digest.unread'), num: true }]} />
                <Table.Body>
                  {CATEGORIES.filter((c) => rows.some((r) => r.category === c)).map((c) => (
                    <Table.Row key={c}><Table.RowHead>{categoryName(c)}</Table.RowHead><Table.Cell className="num">{number(sum((r) => r.category === c))}</Table.Cell><Table.Cell className="num">{number(sum((r) => r.category === c, 'unread'))}</Table.Cell></Table.Row>
                  ))}
                </Table.Body>
              </Table.Table>
            ) : <Empty>{t('mail.empty')}</Empty>}
          </Card>
        )
      })}
    </>
  )
}

const ruleText = (r: MailRule) => t('mail.rules.text', { field: t(`mail.rules.${r.field}`), op: t(`mail.rules.${r.op}`), value: r.value, category: categoryName(r.category), level: levelName(r.level) })

function Rules({ d }: { d: MailView }) {
  const [f, setF] = useState<Pick<MailRule, 'field' | 'op' | 'value' | 'category' | 'level'>>({ field: 'domain', op: 'is', value: '', category: 'other', level: 'normal' })
  const [tried, setTried] = useState<{ count: number; of: number; examples: { from: string; subject: string }[] } | null>(null)
  const set = <K extends keyof typeof f>(k: K) => (v: (typeof f)[K]) => { setF((x) => ({ ...x, [k]: v })); setTried(null) }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (await send('/api/m/mail/rules', 'POST', f)) { setF((x) => ({ ...x, value: '' })); setTried(null) }
  }
  const test = () => api<NonNullable<typeof tried>>(`/api/m/mail/try?${new URLSearchParams({ field: f.field, op: f.op, value: f.value })}`).then(setTried, (e: Error) => toast(e.message))
  return (
    <div className="cols">
      <Card title={t('mail.rules.title')} note={t('mail.rules.lead')}>
        {!d.rules.length && <Empty>{t('mail.rules.empty')}</Empty>}
        <ul className="list">
          {d.rules.map((r) => (
            <li key={r.id}>
              <div><p>{ruleText(r)}</p><p className="m">{t('mail.rules.hits', { count: r.hits })}</p></div>
              <Button type="button" className="btn small danger" onClick={() => send(`/api/m/mail/rules/${r.id}`, 'DELETE')}>{t('mail.rules.delete')}</Button>
            </li>
          ))}
        </ul>
      </Card>
      <Card title={t('mail.rules.add')}>
        <form className="pad" onSubmit={submit}>
          <Picker label={t('mail.rules.field')} value={f.field} onChange={set('field')} options={[['domain', t('mail.rules.domain')], ['from', t('mail.rules.from')], ['subject', t('mail.rules.subject')]]} />
          <Picker label={t('mail.rules.op')} value={f.op} onChange={set('op')} options={[['is', t('mail.rules.is')], ['contains', t('mail.rules.contains')]]} />
          <TextField label={t('mail.rules.value')} value={f.value} onChange={set('value')} maxLength={200} required />
          <Picker label={t('mail.category.label')} value={f.category} onChange={set('category')} options={categoryOptions()} />
          <Picker label={t('mail.level.label')} value={f.level} onChange={set('level')} options={levelOptions()} />
          <div className="row end">
            <Button type="button" className="btn" disabled={f.value.trim().length < 2} onClick={test}>{t('mail.rules.try')}</Button>
            <Button type="submit" className="primary" disabled={f.value.trim().length < 2}>{t('common.save')}</Button>
          </div>
          {tried && (
            <>
              <p role="status">{t('mail.rules.tried', { count: tried.count, of: tried.of })}</p>
              <ul className="list">{tried.examples.map((m, i) => <li key={i}><div><p>{visible(m.subject)}</p><p className="m">{visible(m.from)}</p></div></li>)}</ul>
            </>
          )}
        </form>
      </Card>
    </div>
  )
}

function Accounts({ d, go }: { d: MailView; go: PageProps['go'] }) {
  const [connection, setConnection] = useState('')
  const [kind, setKind] = useState<'' | 'personal' | 'work'>('')
  const [removing, setRemoving] = useState<MailAccount | null>(null)
  const add = async (e: FormEvent) => {
    e.preventDefault()
    if (await send('/api/m/mail/accounts', 'POST', { connection: connection || d.free[0]?.id, kind })) { setConnection(''); setKind('') }
  }
  let form: ReactNode
  if (!d.vault) form = <Empty>{t('mail.accounts.vault')}</Empty>
  else if (!d.free.length) form = <Empty>{t('mail.accounts.noConnection')} <NavLink to="/tools" go={go}>{t('mail.accounts.connect')}</NavLink></Empty>
  else form = (
    <form className="pad" onSubmit={add}>
      <Picker label={t('mail.accounts.connection')} value={connection || d.free[0].id} onChange={setConnection} options={d.free.map((c) => [c.id, c.name] as const)} />
      {/* No default: what a mailbox is decides what is kept about it. */}
      <Segmented label={t('mail.accounts.kind')} value={kind} onChange={setKind} options={[['personal', t('mail.account.personal')], ['work', t('mail.account.work')]]} />
      {kind === 'work' && <p className="warnink">{t('mail.accounts.workNote')}</p>}
      <div className="row end"><Button type="submit" className="primary" disabled={!kind}>{t('mail.accounts.add')}</Button></div>
    </form>
  )
  return (
    <>
      <States d={d} go={go} />
      <div className="cols">
        <Card title={t('mail.accounts.title')}>
          {!d.accounts.length && <Empty>{t('mail.none')}</Empty>}
          <ul className="list">
            {d.accounts.map((a) => (
              <li key={a.id}>
                <div>
                  <p><Brand name={a.name} mark /><strong>{a.name}</strong> <span className={`chip ${a.kind === 'work' ? 'warn' : ''}`}>{t(`mail.account.${a.kind}`)}</span></p>
                  <Option label={t('mail.accounts.jev')} checked={a.jev} disabled={a.kind === 'work' || (!d.jev_ready && !a.jev)} onChange={(jev) => send(`/api/m/mail/accounts/${a.id}`, 'PUT', { jev })} />
                  <p className="m">{a.kind === 'work' ? t('mail.accounts.noJevWork') : d.jev_ready ? t('mail.accounts.jevNote') : t('mail.accounts.jevOff')}</p>
                </div>
                <Button type="button" className="btn small danger" onClick={() => setRemoving(a)}>{t('mail.accounts.remove')}</Button>
              </li>
            ))}
          </ul>
        </Card>
        <Card title={t('mail.accounts.add')} note={t('mail.accounts.addNote')}>{form}</Card>
      </div>
      {removing && <Confirm title={t('mail.accounts.removeTitle', { name: removing.name })} text={t('mail.accounts.removeText')} action={t('mail.accounts.remove')} onClose={() => setRemoving(null)} onYes={() => send(`/api/m/mail/accounts/${removing.id}`, 'DELETE')} />}
    </>
  )
}

export default function Mail({ url, go }: PageProps) {
  const q = useLive<MailView>('/api/m/mail/list')
  const tab = url.split('?')[0].split('/')[2]
  return (
    <>
      <PageHeader title={t(tab === 'digest' ? 'nav.digest' : tab === 'rules' ? 'nav.mailRules' : tab === 'accounts' ? 'nav.mailAccounts' : 'nav.mail')} lead={t('mail.lead')} />
      <Load q={q} rows={6}>
        {(d) => (tab === 'digest' ? <Digest d={d} go={go} /> : tab === 'rules' ? <Rules d={d} /> : tab === 'accounts' ? <Accounts d={d} go={go} /> : <Inbox d={d} go={go} />)}
      </Load>
    </>
  )
}
