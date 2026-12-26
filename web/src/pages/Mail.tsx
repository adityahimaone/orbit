import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { send, toast } from '../actions'
import { api } from '../api'
import type { PageProps } from '../App'
import { age, dateTime, number, visible, type Mark } from '../format'
import { locale, t, tx } from '../i18n'
import { useLive } from '../live'
import type { KanbanBoards, Mail as Item, MailAccount, MailBody, MailCategory, MailLevel, MailRule, MailView } from '../types'
import { Brand } from '../ui/brand'
import { Button } from '../ui/button'
import { Option } from '../ui/checkbox'
import { SearchBox, TextField } from '../ui/form'
import { Icon } from '../ui/icons'
import { Card, Confirm, Dot, Empty, Load, PageHeader, Segmented, Status } from '../ui/kit'
import { ExtLink, NavLink } from '../ui/link'
import { MailFrame } from '../ui/mail-frame'
import { Picker } from '../ui/picker'
import { Legend, type RowPart, Rows, Treemap } from '../ui/plot'
import { SidePanel } from '../ui/sheet'
import * as Table from '../ui/table'
import { Tip } from '../ui/tooltip'

const LEVELS: MailLevel[] = ['urgent', 'important', 'normal', 'low']
const CATEGORIES: MailCategory[] = ['security', 'money', 'dev', 'personal', 'newsletter', 'promotion', 'social', 'other']
const MARK: Record<MailLevel, Mark> = { urgent: 'danger', important: 'warn', normal: 'ok', low: 'off' }
const levelName = (l: string) => tx(`mail.level.${l}`, l)
const categoryName = (c: string) => tx(`mail.category.${c}`, c)
const levelOptions = () => LEVELS.map((l) => [l, levelName(l)] as const)
const categoryOptions = () => CATEGORIES.map((c) => [c, categoryName(c)] as const)
const sender = (from: string) => visible(from.replace(/\s*<[^>]*>\s*$/, '').replace(/^["']|["']$/g, '') || from)
const address = (from: string) => (/<([^<>]+)>/.exec(from)?.[1] ?? from).trim().toLowerCase()
const key = (m: Item) => `${m.account}/${m.thread}`
const initials = (from: string) => {
  const clean = sender(from).trim()
  const parts = clean.split(/[\s.@_-]+/).filter(Boolean)
  if (!parts.length) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
}
const avatarTone = (from: string) => {
  let h = 0
  const s = address(from)
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0
  return h % 6
}
const shortTime = (at: number, now: number) => {
  const d = new Date(at * 1000)
  const n = new Date(now)
  if (d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate()) {
    return d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })
  }
  if (d.getFullYear() === n.getFullYear()) return d.toLocaleDateString(locale(), { day: 'numeric', month: 'short' })
  return d.toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' })
}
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

function Avatar({ from }: { from: string }) {
  return <span className="mail-avatar" data-tone={avatarTone(from)} aria-hidden="true">{initials(from)}</span>
}

/** Compact mailbox sync strip, with a single alert banner only when an account needs attention. */
function States({ d, go }: { d: MailView; go: PageProps['go'] }) {
  const [now] = useState(Date.now)
  const issues = d.accounts.filter((a) => a.missing.length > 0 || !!a.error)
  return (
    <div className="mail-states">
      <ul className="mail-acct-strip">
        {d.accounts.map((a) => {
          const state: Mark = a.missing.length || a.error ? 'warn' : a.stale ? 'unknown' : 'ok'
          const synced = !a.synced_at ? t('mail.state.never') : a.stale ? t('mail.state.stale', { age: age(a.synced_at, now) }) : t('mail.state.synced', { age: age(a.synced_at, now) })
          return (
            <li key={a.id} className={`mail-acct-pill${state === 'warn' ? ' is-warn' : ''}`}>
              <Dot s={state} />
              <span className="mail-acct-name">{a.name}</span>
              <span className="mail-acct-age">{synced}</span>
              <Tip text={t('mail.state.syncNow')}>
                <Button type="button" className="icon mail-sync-btn" aria-label={`${t('mail.state.syncNow')} · ${a.name}`} onClick={() => send(`/api/m/mail/accounts/${a.id}/sync`, 'POST')}>
                  <Icon name="sync" size={14} />
                </Button>
              </Tip>
            </li>
          )
        })}
      </ul>
      {issues.length > 0 && (
        <div className="mail-alerts" role="status">
          {issues.map((a) => (
            <div key={a.id} className="banner mail-alert-row">
              <span className="mail-alert-text">
                <strong>{a.name}:</strong>{' '}
                {a.missing.length ? (
                  <>{t('mail.state.missing', { name: a.name, tools: a.missing.join(', ') })} <NavLink to="/tools/tools" go={go}>{t('mail.state.approve')}</NavLink></>
                ) : (
                  tx(`errors.${a.error}`, a.error)
                )}
              </span>
              <Button type="button" className="btn small" onClick={() => send(`/api/m/mail/accounts/${a.id}/sync`, 'POST')}>{t('mail.state.syncNow')}</Button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function CardAdder({ mail }: { mail: Item }) {
  const q = useLive<KanbanBoards>('/api/m/kanban/list')
  const [board, setBoard] = useState('')
  const open = q.data?.boards.filter((b) => !b.archived_at) ?? []
  if (!open.length) return null
  const chosen = board || open[0].id
  return (
    <div className="row mail-card-adder">
      <Picker label={t('mail.board')} hideLabel value={chosen} options={open.map((b) => [b.id, b.name] as const)} onChange={setBoard} />
      <Button type="button" className="btn small" onClick={() => send(`/api/m/kanban/boards/${chosen}/cards`, 'POST', { title: mail.subject.slice(0, 200) }, t('mail.cardAdded'))}>
        <Icon name="board" size={14} />{t('mail.toCard')}
      </Button>
    </div>
  )
}

function Recipients({ to }: { to: string[] }) {
  const [expanded, setExpanded] = useState(false)
  if (!to.length) return null
  const shown = expanded ? to : to.slice(0, 2)
  const extra = to.length - shown.length
  return (
    <div className="mail-to">
      <span className="m">{t('mail.to', { to: visible(shown.join(', ')) })}</span>
      {extra > 0 && (
        <Button type="button" className="link mail-to-btn" onClick={() => setExpanded(true)}>
          {t('mail.toMore', { count: extra })}
        </Button>
      )}
      {expanded && to.length > 2 && (
        <Button type="button" className="link mail-to-btn" onClick={() => setExpanded(false)}>
          {t('mail.hideRecipients')}
        </Button>
      )}
    </div>
  )
}

function PlainBody({ text }: { text: string }) {
  const blocks: { quoted: boolean; lines: string[] }[] = []
  for (const line of visible(text).split('\n')) {
    const quoted = line.trimStart().startsWith('>')
    const last = blocks.at(-1)
    if (last && last.quoted === quoted) last.lines.push(line)
    else blocks.push({ quoted, lines: [line] })
  }
  return (
    <div className="mailplain">
      {blocks.map((b, i) => (
        <pre key={i} className={b.quoted ? 'mailbody quoted' : 'mailbody'}>{b.lines.join('\n')}</pre>
      ))}
    </div>
  )
}

function ThreadMessage({ m, defaultOpen, viewMode }: { m: MailBody['messages'][number]; defaultOpen: boolean; viewMode: 'html' | 'text' }) {
  const [expanded, setExpanded] = useState(defaultOpen)
  const showHtml = viewMode === 'html' && !!m.html
  if (!expanded) {
    return (
      <article className="mail-msg is-collapsed">
        <Button type="button" className="mail-msg-toggle" aria-expanded={false} onClick={() => setExpanded(true)}>
          <Avatar from={m.from} />
          <span className="mail-msg-who">{sender(m.from)}</span>
          <span className="mail-msg-snippet m">{visible(m.body).replace(/\s+/g, ' ').slice(0, 120)}</span>
          {m.date && <span className="mail-msg-date m">{dateTime(m.date)}</span>}
        </Button>
      </article>
    )
  }
  return (
    <article className="mail-msg">
      <header className="mail-msg-head">
        <Avatar from={m.from} />
        <div className="mail-msg-meta">
          <div className="mail-msg-top">
            <strong>{sender(m.from)}</strong>
            <span className="mail-msg-addr">{address(m.from)}</span>
            {m.date && <span className="mail-msg-date m">{dateTime(m.date)}</span>}
            {!defaultOpen && (
              <Button type="button" className="link mail-to-btn" onClick={() => setExpanded(false)}>
                {t('mail.view.collapseMessage')}
              </Button>
            )}
          </div>
          <Recipients to={m.to} />
        </div>
      </header>
      <div className="mail-msg-content">
        {showHtml ? (
          <MailFrame
            html={m.html!}
            label={t('mail.view.frame')}
            blockedLabel={(count) => t('mail.view.imagesBlocked', { count })}
          />
        ) : (
          <PlainBody text={m.body} />
        )}
        {m.cut && <p className="m mail-cut">{t('mail.truncated')}</p>}
      </div>
    </article>
  )
}

function Reader({ mail, account, go, offer, setOffer, viewMode, setViewMode }: { mail: Item; account?: MailAccount; go: PageProps['go']; offer: boolean; setOffer: (v: boolean) => void; viewMode: 'html' | 'text'; setViewMode: (v: 'html' | 'text') => void }) {
  const q = useLive<MailBody>(`/api/m/mail/thread/${key(mail)}`)
  const path = `/api/m/mail/thread/${key(mail)}`
  const domain = address(mail.from).split('@')[1]
  const set = async (change: { level?: string; category?: string }) => { if (await send(path, 'PUT', change)) setOffer(true) }
  const rule = async (field: 'from' | 'domain', value: string) => {
    if (await send('/api/m/mail/rules', 'POST', { field, op: 'is', value, category: mail.category, level: mail.level })) setOffer(false)
  }
  const hasHtml = !!q.data?.messages.some((m) => !!m.html)
  const gmailUrl = q.data?.messages.at(-1)?.url

  return (
    <div className="reader">
      <div className="reader-bar">
        <div className="reader-bar-left">
          <Tip text={t('mail.doneHint')}>
            <Button type="button" className={mail.done ? 'btn small' : 'primary small'} onClick={() => send(path, 'PUT', { done: !mail.done })}>
              <Icon name={mail.done ? 'undo' : 'check'} size={14} />
              {t(mail.done ? 'mail.reopen' : 'mail.done')}
            </Button>
          </Tip>
          <span data-pick="level"><Picker hideLabel label={t('mail.level.label')} value={mail.level} options={levelOptions()} onChange={(level) => set({ level })} /></span>
          <span data-pick="category"><Picker hideLabel label={t('mail.category.label')} value={mail.category} options={categoryOptions()} onChange={(category) => set({ category })} /></span>
        </div>
        <div className="reader-bar-right">
          {hasHtml && (
            <Segmented
              label={t('mail.view.label')}
              value={viewMode}
              onChange={setViewMode}
              options={[['html', t('mail.view.html')], ['text', t('mail.view.text')]] as const}
            />
          )}
          {gmailUrl && (
            <ExtLink href={gmailUrl} className="aslink btn small">
              <Icon name="external" size={14} />
              {t('mail.view.openGmail')}
            </ExtLink>
          )}
        </div>
      </div>

      {offer && domain && (
        <div className="reader-offer">
          <Button type="button" className="btn small" onClick={() => rule('from', address(mail.from))}>{t('mail.alwaysSender')}</Button>
          <Button type="button" className="btn small" onClick={() => rule('domain', domain)}>{t('mail.alwaysDomain', { domain })}</Button>
        </div>
      )}

      <div className="reader-scroll">
        <header className="reader-head">
          <h2 className="reader-subject">{visible(mail.subject)}</h2>
          <div className="reader-submeta">
            <Status s={MARK[mail.level]} label={levelName(mail.level)} />
            <span className="chip">{categoryName(mail.category)}</span>
            {mail.review && <span className="chip warn">{t('mail.check')}</span>}
            <Account account={account} />
            <span className="m">{why(mail)}</span>
            {mail.facts.map((f, i) => <span key={i} className="chip mail-fact">{f}</span>)}
          </div>
          {/* Suggestions only. Work mail has none: its words must not be copied into other pages. */}
          {account?.kind === 'personal' && (
            <div className="reader-actions">
              {mail.due && (
                <NavLink className="aslink btn small" go={go} to={`/renewal?${new URLSearchParams({ add: mail.subject.slice(0, 100), due: mail.due })}`}>
                  <Icon name="ren" size={14} />{t('mail.toRenewal')}
                </NavLink>
              )}
              <CardAdder mail={mail} />
            </div>
          )}
        </header>

        <div className="reader-thread">
          <Load q={q} rows={5}>
            {({ messages }) => (
              <>
                {messages.map((m, i) => (
                  <ThreadMessage key={i} m={m} defaultOpen={i === messages.length - 1} viewMode={viewMode} />
                ))}
                <p className="m reader-foot">{t('mail.link')}</p>
              </>
            )}
          </Load>
        </div>
      </div>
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
  const [viewMode, setViewMode] = useState<'html' | 'text'>('html')
  const [now] = useState(Date.now)
  const query = new URLSearchParams({ box, ...(account && { account }), ...(category && { category }) })
  const q = useLive<{ mails: Item[]; more: boolean }>(`/api/m/mail/threads?${query}`)
  const [find, setFind] = useState('')
  // Looks through what is loaded: subject, sender and snippet.
  const matching = (list: Item[]) => {
    const needle = find.trim().toLowerCase()
    if (!needle) return list
    return list.filter((m) => `${m.subject} ${m.from} ${m.snippet ?? ''}`.toLowerCase().includes(needle))
  }
  const mails = matching(q.data?.mails ?? [])
  const current = mails.find((m) => key(m) === selected) ?? mails[0]
  const read = mails.find((m) => key(m) === reading)
  const accounts = new Map(d.accounts.map((a) => [a.id, a]))
  const open = (m: Item) => { setSelected(key(m)); setReading(key(m)); setOffer(false) }
  const hasFilters = !!(find.trim() || account || category || box !== 'all')
  const clearFilters = () => { setFind(''); setAccount(''); setCategory(''); setBox('all') }

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (e.metaKey || e.ctrlKey || e.altKey || el.closest('input,textarea,[role=dialog],[role=listbox],[role=combobox]') || !current) return
      const i = mails.indexOf(current)
      const move = (to: number) => {
        const next = mails[Math.min(mails.length - 1, Math.max(0, to))]
        const k = key(next)
        setSelected(k)
        if (reading && !narrow()) { setReading(k); setOffer(false) }
        requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-mail-key="${CSS.escape(k)}"]`)?.scrollIntoView({ block: 'nearest' }))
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
      else if (e.key === 'v' && read) setViewMode((v) => (v === 'html' ? 'text' : 'html'))
      else return
      e.preventDefault()
    }
    addEventListener('keydown', on)
    return () => removeEventListener('keydown', on)
  })

  if (!d.accounts.length) return <Card><Empty>{t('mail.none')} <NavLink to="/mail/accounts" go={go}>{t('mail.setup')}</NavLink></Empty></Card>
  const reader = read && <Reader key={reading} mail={read} account={accounts.get(read.account)} go={go} offer={offer} setOffer={setOffer} viewMode={viewMode} setViewMode={setViewMode} />
  return (
    <div className="inbox-page">
      <States d={d} go={go} />
      <div className="mail-controls">
        <div className="mailbar">
          <SearchBox label={t('mail.search')} placeholder={t('mail.search')} value={find} onChange={setFind} />
          {d.accounts.length > 1 && (
            <Picker hideLabel label={t('mail.account.label')} value={account} onChange={setAccount} options={[['', t('mail.account.all')], ...d.accounts.map((a) => [a.id, a.kind === 'work' ? `${a.name} (${t('mail.account.work')})` : a.name] as const)]} />
          )}
          <Picker hideLabel label={t('mail.category.label')} value={category} onChange={setCategory} options={[['', t('mail.category.all')], ...categoryOptions()]} />
          {hasFilters && <Button type="button" className="btn small" onClick={clearFilters}>{t('mail.clearFilters')}</Button>}
        </div>
        <div className="mail-tabs">
          <Segmented label={t('mail.box.label')} value={box} onChange={setBox} options={[['all', t('mail.box.all')] as const, ...levelOptions(), ['review', t('mail.box.review')] as const, ['done', t('mail.box.done')] as const]} />
          {q.data && <span className="m mail-count">{t('mail.count', { count: mails.length })}</span>}
        </div>
      </div>

      <Card title={t('nav.mail')} quiet className="mail-shell">
        <div className="mail-split">
          <div className="mail-list-pane">
            <Load q={q} rows={7}>
              {({ mails: loaded, more }) => {
                const shown = matching(loaded)
                return (
                  <>
                    {!shown.length && (
                      <div className="mail-empty-list">
                        <Empty>{t(find || account || category ? 'mail.noMatch' : 'mail.empty')}</Empty>
                        {hasFilters && <Button type="button" className="btn small" onClick={clearFilters}>{t('mail.clearFilters')}</Button>}
                      </div>
                    )}
                    <ul className="list mails">
                      {shown.map((m) => {
                        const acc = accounts.get(m.account)
                        const isPicked = m === current
                        const isReading = m === read
                        return (
                          <li key={key(m)} data-mail-key={key(m)} data-level={m.level} className={`${isPicked ? 'picked' : ''}${isReading ? ' reading' : ''}${m.unread ? ' is-unread' : ''}`.trim()}>
                            <Button type="button" className="mailrow" aria-current={isReading || isPicked || undefined} onClick={() => open(m)}>
                              <span className="mailrow-lead">
                                <span className={m.unread ? 'mail-unread-dot' : 'mail-unread-dot off'} aria-hidden="true" />
                                <Avatar from={m.from} />
                              </span>
                              <span className="mailrow-body">
                                <span className="mailrow-top">
                                  <span className={m.unread ? 'who unread' : 'who'}>{sender(m.from)}</span>
                                  {m.unread && <span className="sr">{t('mail.unread')}</span>}
                                  <span className="mail-time">{shortTime(m.at, now)}</span>
                                </span>
                                <span className={m.unread ? 'subject unread' : 'subject'}>{visible(m.subject)}</span>
                                {m.snippet && <span className="snippet">{visible(m.snippet)}</span>}
                                <span className="mailrow-meta">
                                  {(m.level === 'urgent' || m.level === 'important') && <Status s={MARK[m.level]} label={levelName(m.level)} />}
                                  <span className="mail-cat">{categoryName(m.category)}</span>
                                  {m.review && <span className="chip warn">{t('mail.check')}</span>}
                                  {acc?.kind === 'work' && <Account account={acc} />}
                                  {acc?.kind !== 'work' && d.accounts.length > 1 && acc && <span className="mail-acct-tag">{acc.name}</span>}
                                </span>
                              </span>
                            </Button>
                          </li>
                        )
                      })}
                    </ul>
                    {more && <p className="m pad">{t('mail.more')}</p>}
                  </>
                )
              }}
            </Load>
          </div>
          {!narrow() && (
            <div className="mail-reader-pane">
              {reader || (
                <div className="mail-reader-empty">
                  <span className="mail-reader-icon"><Icon name="mail" size={24} /></span>
                  <p className="mail-reader-empty-title">{t('mail.select')}</p>
                  <p className="m">{t('mail.keys')}</p>
                </div>
              )}
            </div>
          )}
        </div>
      </Card>
      {narrow() && reader && <SidePanel title={sender(read!.from)} onClose={() => setReading('')}>{reader}</SidePanel>}
      <p className="m mail-footnote">{t('mail.keys')} {t('mail.keep', { days: d.keep_days })}</p>
    </div>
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
  const test = () => api<NonNullable<typeof tried>>(`/api/m/mail/try?${new URLSearchParams({ field: f.field, op: f.op, value: f.value })}`).then(setTried, (e: Error) => toast.error(e.message))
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
