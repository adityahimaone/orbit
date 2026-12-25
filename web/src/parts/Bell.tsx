import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/react/menu'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@ui-sdk/react/popover'
import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement, type RefObject } from 'react'
import { send } from '../actions'
import { age, attentionDetail, attentionTitle, dateTime, itemPath, moduleName, type Mark } from '../format'
import { t, tx } from '../i18n'
import { useLive } from '../live'
import type { NoticeCategory, NoticeView } from '../types'
import { Button } from '../ui/button'
import { Icon } from '../ui/icons'
import { Dot, Empty, Load, Segmented } from '../ui/kit'
import { NavLink } from '../ui/link'

type Filter = 'all' | NoticeCategory
const CATEGORIES: NoticeCategory[] = ['security', 'system', 'email', 'data', 'agents']
const MARK: Record<string, Mark> = { danger: 'danger', warn: 'warn', info: 'unknown', resolved: 'ok' }
const source = (module: string) => (module === 'core' ? 'Orbit' : moduleName(module))
const titled = (level: string, code: string, params: Record<string, string | number>) => {
  if (level === 'resolved') return t('bell.resolved', { title: attentionTitle(code, params) })
  const p = typeof params.name === 'string' ? { ...params, name: params.name.replace(/^gmail:/, 'Gmail ') } : params
  return tx(`bell.code.${code}`, code, p)
}
const mute = (module: string, code: string, on: boolean) => send('/api/notices/mute', 'POST', { module, code, on })
const read = (id?: number) => send('/api/notices/read', 'POST', id ? { id } : {}, id ? undefined : t('bell.allRead'))

/** Up and down move between items, right goes to the item's actions and left comes back. */
function arrows(e: KeyboardEvent<HTMLDivElement>) {
  const at = document.activeElement as HTMLElement | null
  const row = at?.closest('li')
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    const to = row?.querySelector<HTMLElement>(e.key === 'ArrowRight' ? '.rowmenu' : '.hit')
    if (to) { e.preventDefault(); to.focus() }
    return
  }
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>('.hit')]
  const now = row ? items.indexOf(row.querySelector<HTMLElement>('.hit')!) : -1
  const next = { ArrowDown: now + 1, ArrowUp: now < 0 ? items.length - 1 : now - 1, Home: 0, End: items.length - 1 }[e.key]
  if (next === undefined || !items.length) return
  e.preventDefault()
  items[Math.max(0, Math.min(items.length - 1, next))].focus()
}

type Row = { id: string; to: string; mark: Mark; title: string; summary: string; module: string; at: number; unread: boolean; times: number; done?: boolean; onOpen?: () => void; actions: [string, () => unknown][] }

function Item({ r, open }: { r: Row; open: (to: string) => void }) {
  return (
    <li className={[r.unread && 'new', r.done && 'done'].filter(Boolean).join(' ') || undefined}>
      <NavLink className="hit" to={r.to} go={(to) => { r.onOpen?.(); open(to) }}>
        <Dot s={r.mark} />
        <span className="text">
          <span className="sr">{t(`status.${r.mark}`)}: </span>
          <span className="title">{r.title}</span>
          {r.summary && <span className="brief">{r.summary}</span>}
          <span className="meta">
            {source(r.module)}{r.at > 0 && <> · <time dateTime={new Date(r.at * 1000).toISOString()} aria-label={dateTime(r.at)}>{age(r.at, Date.now())}</time></>}
            {r.times > 1 && ` · ${t('bell.times', { count: r.times })}`}{r.unread && <b> · {t('bell.new')}</b>}
          </span>
        </span>
      </NavLink>
      <Menu>
        <MenuTrigger className="icon rowmenu" aria-label={t('bell.actions', { title: r.title })}><Icon name="more" size={16} /></MenuTrigger>
        <MenuContent align="end">
          {r.actions.map(([label, run]) => <MenuItem key={label} onSelect={() => void run()}>{label}</MenuItem>)}
        </MenuContent>
      </Menu>
    </li>
  )
}

function Panel({ open, list }: { open: (to: string) => void; list: RefObject<HTMLDivElement | null> }) {
  const q = useLive<NoticeView>('/api/notices')
  const [picked, setPicked] = useState<Filter>('all')
  const [showMuted, setShowMuted] = useState(false)
  const d = q.data
  // A chip for a category with nothing in it would only lead to an empty list.
  const present = CATEGORIES.filter((c) => d?.open.some((i) => i.category === c) || d?.notices.some((n) => n.category === c))
  const tab: Filter = picked !== 'all' && present.includes(picked) ? picked : 'all'
  const mine = <T extends { category: NoticeCategory }>(rows: T[]) => rows.filter((r) => tab === 'all' || r.category === tab)
  const go = (path: string) => ({ to: path, label: t('bell.openPage') })
  return (
    <>
      <header>
        <PopoverTitle>{t('nav.notices')}</PopoverTitle>
        <span className="m" role="status">{!!d?.unread && t('nav.unread', { count: d.unread })}</span>
        <span className="grow" />
        <Button type="button" className="btn small" disabled={!d?.unread} onClick={() => read()}>{t('bell.markAll')}</Button>
        <NavLink className="icon gear" aria-label={t('bell.settings')} to="/settings/notifications/bell" go={open}><Icon name="set" size={16} /></NavLink>
      </header>
      {present.length > 1 && <div className="bellchips"><Segmented label={t('bell.category')} value={tab} onChange={setPicked} options={(['all', ...present] as Filter[]).map((c) => [c, t(`bell.tab.${c}`)] as const)} /></div>}
      <div className="scroll" ref={list} tabIndex={-1} aria-label={t('nav.notices')} role="group" onKeyDown={arrows}>
        <Load q={q}>
          {(d) => {
            const now: Row[] = mine(d.open).map((i) => ({
              id: i.key, to: itemPath(i), mark: i.severity, title: attentionTitle(i.code, i.params), summary: attentionDetail(i), module: i.module, at: i.at, unread: i.unread, times: 1,
              actions: [
                [go(itemPath(i)).label, () => open(itemPath(i))],
                [t('bell.snooze'), () => send(`/api/attention/${encodeURIComponent(i.key)}/snooze`, 'POST')],
                [t('bell.mute'), () => mute(i.module, i.code, true)],
              ],
            }))
            const earlier: Row[] = mine(d.notices).map((n) => {
              const seen = () => { if (n.unread) void read(n.id) }
              return {
                id: String(n.id), to: n.href, mark: MARK[n.level] ?? 'unknown', title: titled(n.level, n.code, n.params), summary: '', module: n.module, at: n.at, unread: n.unread, times: n.times, done: n.level === 'resolved', onOpen: seen,
                actions: [
                  [t('bell.openPage'), () => { seen(); open(n.href) }],
                  ...(n.unread ? [[t('bell.markRead'), () => read(n.id)] as [string, () => unknown]] : []),
                  [t('bell.mute'), () => mute(n.module, n.code, true)],
                ],
              }
            })
            return (
              <>
                {!now.length && !earlier.length && <Empty>{t('bell.fine')} {t('bell.quiet')}</Empty>}
                {([[t('bell.open'), now], [t('bell.happened'), earlier]] as const).map(([name, rows]) => !!rows.length && (
                  <section key={name} aria-label={name}>
                    <h3>{name}</h3>
                    <ul>{rows.map((r) => <Item key={r.id} r={r} open={open} />)}</ul>
                  </section>
                ))}
                {d.muted.length > 0 && (
                  <section>
                    <Button type="button" className="btn small" aria-expanded={showMuted} onClick={() => setShowMuted(!showMuted)}>{t('bell.muted')} ({d.muted.length})</Button>
                    {showMuted && (
                      <ul>
                        {d.muted.map((m) => {
                          const [module, code] = m.split('/')
                          return (
                            <li key={m} className="mutedrow">
                              <span>{source(module)}: {tx(`bell.kind.${code}`, code.replaceAll('_', ' '))}</span>
                              <Button type="button" className="btn small" onClick={() => mute(module, code, false)}>{t('bell.unmute')}</Button>
                            </li>
                          )
                        })}
                      </ul>
                    )}
                  </section>
                )}
              </>
            )
          }}
        </Load>
      </div>
      <footer><NavLink to="/logs?log=attention" go={open}>{t('bell.viewAll')}</NavLink></footer>
    </>
  )
}

export default function Bell({ go, open, onOpenChange, children }: { go: (to: string) => void; open: boolean; onOpenChange: (open: boolean) => void; children: ReactElement }) {
  // The focus starts on the list, so that the arrow keys work at once.
  const list = useRef<HTMLDivElement>(null)
  // Mounted closed, then opened: a popover that is open from its first render does not move the focus in.
  const [ready, setReady] = useState(false)
  useEffect(() => setReady(true), [])
  return (
    <Popover open={open && ready} onOpenChange={onOpenChange}>
      <PopoverTrigger render={children} />
      <PopoverContent className="bellpop" side="bottom" align="end" sideOffset={8} collisionPadding={12} initialFocus={() => list.current}>
        <Panel list={list} open={(to) => { onOpenChange(false); go(to) }} />
      </PopoverContent>
    </Popover>
  )
}
