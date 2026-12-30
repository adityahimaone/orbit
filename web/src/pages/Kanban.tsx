import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/react/menu'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { act, toast } from '../actions'
import { api, ApiError } from '../api'
import type { PageProps } from '../App'
import { t } from '../i18n'
import { startsOnMove, targetOf } from '../delegate'
import { said, startCard } from '../delegateRun'
import { harnessName } from '../harness'
import { canMove, type CardStatus, dropped, groupOf, groups, place } from '../kanban'
import { reload, useLive, useQuick } from '../live'
import { type BoardSession, useBoardSessions } from '../parts/Herdr'
import { type Card, KanbanColumn, needsYou } from '../parts/KanbanColumn'
import { MergeQueue } from '../parts/KanbanQueue'
import { KanbanDetail } from '../parts/KanbanDetail'
import { CardForm } from '../parts/KanbanComposer'
import { BoardForm } from '../parts/KanbanForms'
import { KanbanImport } from '../parts/KanbanImport'
import { Questions } from '../parts/KanbanQuestion'
import type { KanbanBoards, KanbanTargets, KanbanView } from '../types'
import { Button } from '../ui/button'
import { SearchBox } from '../ui/form'
import { Icon } from '../ui/icons'
import { Card as Panel, Dot, Empty, Load } from '../ui/kit'
import { type Choice, Picker } from '../ui/picker'
import { Scroll } from '../ui/scroll'

const LAST = 'orbit.board'
const LANES = 'orbit.kanban.lanes'
type Move = { id: string; to: CardStatus; before: string | null }

/** The computers that can take a card, and how busy they are. */
function Computers() {
  const machines = useLive<KanbanTargets>('/api/m/kanban/targets').data?.machines ?? []
  if (!machines.length) return null
  return (
    <ul className="kcomputers" aria-label={t('kanban.computers')}>
      {machines.map((m) => <li key={m.id}><Dot s={m.online ? 'ok' : 'off'} /><b>{m.name}</b>{!m.online ? t('kanban.run.offline') : m.busy ? t('kanban.busy', { count: m.busy }) : t('kanban.idle')}</li>)}
    </ul>
  )
}

/** Keys of the board: they do nothing while something is typed or a dialog is open. */
function useKeys(add: (() => void) | null) {
  const latest = useRef(add)
  latest.current = add
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const from = e.target as HTMLElement
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || from.closest('input, textarea, [contenteditable]') || document.querySelector('[role=dialog], [role=alertdialog], [role=menu], [role=listbox]')) return
      const k = e.key.toLowerCase()
      if (k === '/') { e.preventDefault(); document.querySelector<HTMLElement>('[data-search]')?.focus() }
      else if (k === 'c' && latest.current) { e.preventDefault(); latest.current() }
      else if (k === 'j' || k === 'k') {
        const all = [...document.querySelectorAll<HTMLElement>('.kboard [data-card]')].filter((x) => x.offsetParent)
        const next = all[Math.min(all.length - 1, Math.max(0, all.indexOf(from) + (k === 'j' ? 1 : from.dataset.card ? -1 : 1)))]
        if (next) { e.preventDefault(); next.focus(); next.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }
      }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])
}

/** New data is shown through a view transition when a card changes column, so it can be followed. */
function useGlide(next: KanbanView) {
  const [shown, setShown] = useState(next)
  useLayoutEffect(() => {
    if (next === shown) return
    const where = (v: KanbanView) => v.cards.map((c) => `${c.id}:${groupOf(c.status, !!c.run?.progress.asks?.length)}`).join()
    const root = document.documentElement
    if (!document.startViewTransition || where(next) === where(shown) || matchMedia('(prefers-reduced-motion: reduce)').matches) return setShown(next)
    root.dataset.vt = 'board'
    void document.startViewTransition(() => flushSync(() => setShown(next))).finished.finally(() => delete root.dataset.vt)
  }, [next, shown])
  return shown
}

const projectOf = (c: Card) => c.workspace || c.run?.workspace || ''

/** Only what the owner can see in a column: a session that works, and one that waits for them. */
const columnOf = (s: BoardSession) => (s.state === 'working' ? 'running' : s.state === 'blocked' ? 'input' : null)

function Board({ view: latest, card, open, add, adding, openSession }: { view: KanbanView; card: string | null; open: (id: string | null, board?: string) => void; add: () => void; adding: boolean; openSession: () => void }) {
  const [text, setText] = useState('')
  const [label, setLabel] = useState('')
  const [priority, setPriority] = useState('')
  const [harness, setHarness] = useState('')
  const [project, setProject] = useState('')
  const [lanes, setLanes] = useState(() => localStorage.getItem(LANES) === '1')
  const view = useGlide(latest)
  const herdr = useBoardSessions()
  const [mine, setMine] = useState(false)
  /** The card whose question was asked for. */
  const [asked, setAsked] = useState<string | null>(null)
  const [dragged, setDragged] = useState<string | null>(null)
  const [pending, setPending] = useState<Move | null>(null)
  // New data from the server replaces what was shown in advance.
  useEffect(() => setPending(null), [view])
  const cards = useMemo(() => (pending ? place(view.cards, pending.id, pending.to, pending.before) : view.cards), [view, pending])
  const all = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards])
  const labels = useMemo(() => [...new Set(view.cards.flatMap((c) => c.labels))].sort(), [view])
  const readOnly = !!view.board.archived_at
  // While a harness works on a card here, look more often, so its end shows right away.
  useQuick(view.cards.some((c) => c.mode === 'managed' && c.status === 'in_progress' && !c.waiting))
  useKeys(readOnly ? null : add)
  // A faded edge says that there are more columns that way.
  const edges = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const box = edges.current, port = box?.querySelector<HTMLElement>('[data-slot=scroll-area-viewport]')
    if (!box || !port) return
    const mark = () => {
      box.toggleAttribute('data-before', port.scrollLeft > 4)
      box.toggleAttribute('data-after', port.scrollLeft + port.clientWidth < port.scrollWidth - 4)
    }
    const watch = new ResizeObserver(mark)
    watch.observe(port)
    if (port.firstElementChild) watch.observe(port.firstElementChild)
    port.addEventListener('scroll', mark, { passive: true })
    return () => { watch.disconnect(); port.removeEventListener('scroll', mark) }
  }, [])

  const move = async (id: string, to: CardStatus, before: string | null = null) => {
    const c = view.cards.find((x) => x.id === id)
    if (!c || pending) return
    // Handing a card over starts it, which asks for the passkey.
    const starts = startsOnMove(c, to)
    setPending({ id, to: starts ? 'in_progress' : to, before })
    let status = to
    const shift = async () => { status = (await api<{ status: CardStatus }>(`/api/m/kanban/cards/${id}/move`, 'POST', { status: to, before, version: c.version })).status }
    let started = starts
    let after = { waiting: false }
    const ok = await act(async () => {
      if (!starts) return shift()
      try {
        after = await startCard(id, targetOf(c), c.status === 'review')
      } catch (e) {
        // A card that waits for another is only moved. It is held in Blocked.
        if (!(e instanceof ApiError && e.code === 'card_blocked')) throw e
        started = false
        await shift()
      }
    }, () => (started ? said(after) : t('kanban.moved', { column: t(`kanban.status.${to}`) })))
    if (!ok) { setPending(null); void reload() } else if (!started && status !== to) toast.warning(t('kanban.heldBack'))
  }

  const q = text.trim().toLowerCase()
  // A label that was filtered on can disappear from the board; then the filter goes too.
  const wanted = labels.includes(label) ? label : ''
  const harnesses = [...new Set(view.cards.map((c) => c.run?.harness ?? c.harness).filter(Boolean))].sort()
  const projects = [...new Set(view.cards.map(projectOf).filter(Boolean))].sort()
  const byHarness = harnesses.includes(harness) ? harness : '', byProject = projects.includes(project) ? project : ''
  const match = (c: Card) => (!byHarness || (c.run?.harness ?? c.harness) === byHarness) && (!byProject || projectOf(c) === byProject) && (!q || [c.title, c.workspace, c.harness, ...c.labels].some((v) => v.toLowerCase().includes(q))) && (!wanted || c.labels.includes(wanted)) && (!priority || c.priority === Number(priority)) && (!mine || needsYou(c))
  const visible = cards.filter(match)
  const yours = cards.filter(needsYou).length
  // A session has no label and no priority, so filtering on one leaves it out.
  const sessions = herdr.filter((s) => columnOf(s) && !wanted && !priority && (!byHarness || byHarness === 'claude') && (!byProject || s.folder === byProject) && (!q || [s.folder, s.branch, s.name, 'herdr', 'claude'].some((v) => v.toLowerCase().includes(q))) && (!mine || s.state === 'blocked'))
  const filtered = !!q || !!wanted || !!priority || !!byHarness || !!byProject || mine
  const rows = lanes && projects.length > 1 ? [...new Set([...projects, ...sessions.map((s) => s.folder), ''])].filter((p) => visible.some((c) => projectOf(c) === p) || sessions.some((s) => s.folder === p)) : [null]
  const held = dragged ? all.get(dragged) : undefined
  return (
    <>
      {readOnly && <p className="banner">{t('kanban.archivedNote')}</p>}
      <div className="row kfilters">
        <SearchBox label={t('kanban.find')} placeholder={t('kanban.findHint')} value={text} onChange={setText} keys="/" />
        {!!labels.length && <Picker label={t('kanban.label')} hideLabel value={wanted} options={[['', t('kanban.anyLabel')] as const, ...labels.map((l) => [l, l] as const)]} onChange={setLabel} />}
        <Picker label={t('kanban.priority')} hideLabel value={priority} options={[['', t('kanban.anyPriority')] as const, ...(['3', '2', '1'] as const).map((l) => [l as string, t(`kanban.level.p${l}`)] as const)]} onChange={setPriority} />
        {!!harnesses.length && <Picker label={t('kanban.harnessFilter')} hideLabel value={byHarness} options={[['', t('kanban.anyHarness')] as const, ...harnesses.map((x) => [x, harnessName(x)] as const)]} onChange={setHarness} />}
        {projects.length > 1 && <Picker label={t('kanban.project')} hideLabel value={byProject} options={[['', t('kanban.anyProject')] as const, ...projects.map((x) => [x, x] as const)]} onChange={setProject} />}
        {projects.length > 1 && <Button type="button" className="btn" aria-pressed={lanes} onClick={() => { localStorage.setItem(LANES, lanes ? '' : '1'); setLanes(!lanes) }}>{t('kanban.lanes')}</Button>}
        {(yours > 0 || mine) && <Button type="button" className="btn kyours" aria-pressed={mine} onClick={() => setMine(!mine)}>{t('kanban.needsYou')}<span className="count num">{yours}</span></Button>}
        {filtered && <Button type="button" className="btn" onClick={() => { setText(''); setLabel(''); setPriority(''); setHarness(''); setProject(''); setMine(false) }}>{t('kanban.clear')}</Button>}
        <Computers />
      </div>
      {!readOnly && <MergeQueue cards={cards} open={open} />}
      {filtered && !visible.length && !sessions.length && !!cards.length && <Empty>{t('common.noMatch')}</Empty>}
      <div className={`edges${rows[0] === null ? '' : ' klanes'}`} ref={edges}><Scroll label={t('kanban.columns')} axis="horizontal" className="kboard">
        <div className="krows">
          {rows.map((lane) => (
            <div key={lane ?? 'all'} className="klane">
              {lane !== null && <h2 className="klanename">{lane || t('kanban.noProject')}</h2>}
              <div className="kcols">
                {groups.map((g) => {
                  const column = visible.filter((c) => (lane === null || projectOf(c) === lane) && groupOf(c.status, !!c.run?.progress.asks?.length) === g.id)
                  const to = held ? dropped(g, held.status) : g.drop
                  return (
                    <KanbanColumn
                      key={g.id} board={view.board.id} group={g} all={all} readOnly={readOnly} dragged={dragged} open={open} answer={setAsked} onDrag={setDragged}
                      sessions={sessions.filter((s) => columnOf(s) === g.id && (lane === null || s.folder === lane))} openSession={openSession}
                      // Finished cards pile up, so the latest one is on top.
                      cards={g.id === 'done' ? column.sort((a, b) => b.updated_at - a.updated_at) : column}
                      accepts={!!held && canMove(held.mode, held.status, to) && !(to === 'done' && held.status === to)}
                      onDrop={(before) => { if (dragged && before !== dragged) void move(dragged, to, to === 'done' ? null : before); setDragged(null) }}
                    />
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      </Scroll></div>
      <p className="kkeys m" aria-hidden="true"><kbd>C</kbd>{t('kanban.keys.add')}<kbd>/</kbd>{t('kanban.keys.find')}<kbd>J</kbd><kbd>K</kbd>{t('kanban.keys.walk')}<kbd>↵</kbd>{t('kanban.keys.open')}</p>
      <Questions quiet={!!card || adding || !!dragged} wanted={asked} onClose={() => setAsked(null)} open={(x) => open(x.card_id, x.board_id)} />
      {card && <KanbanDetail labels={labels} id={card} cards={cards} open={open} move={move} readOnly={readOnly} onClose={() => {
        open(null)
        // The card may stand in another column by now, where the panel does not find it again.
        window.setTimeout(() => document.querySelector<HTMLElement>(`[data-card="${card}"]`)?.focus({ preventScroll: true }), 60)
      }} />}
    </>
  )
}

type ChosenProps = { id: string; card: string | null; open: (id: string | null, board?: string) => void; add: () => void; adding: boolean; closeForm: () => void; openSession: () => void }
function Chosen({ id, card, open, add, adding, closeForm, openSession }: ChosenProps) {
  const labels = (v: KanbanView) => [...new Set(v.cards.flatMap((c) => c.labels))].sort()
  return <Load q={useLive<KanbanView>(`/api/m/kanban/boards/${id}`)}>{(view) => (
    <>
      <Board view={view} card={card} open={open} add={add} adding={adding} openSession={openSession} />
      {adding && <CardForm board={id} name={view.board.name} labels={labels(view)} onClose={closeForm} />}
    </>
  )}</Load>
}

/** The owner's boards. The board and the open card are in the address, so both can be linked to. */
export default function Kanban({ url, go }: PageProps) {
  const q = useLive<KanbanBoards>('/api/m/kanban/list')
  const [form, setForm] = useState<'new' | 'edit' | 'card' | 'import' | null>(null)
  const params = new URLSearchParams(url.split('?')[1])
  const boards = q.data?.boards ?? []
  const named = params.get('b') ?? localStorage.getItem(LAST)
  const board = boards.find((b) => b.id === named) ?? boards[0]
  const show = (b: string, card?: string | null) => { localStorage.setItem(LAST, b); go(`/kanban?b=${b}${card ? `&c=${card}` : ''}`) }
  return (
    <>
      <div className="khead">
        <h1>{t('nav.boards')}</h1>
        {board && <Picker label={t('kanban.board')} hideLabel value={board.id} options={boards.map((b): Choice => [b.id, `${b.emoji} ${b.name}`.trim(), { note: b.archived_at ? t('kanban.archived') : t('kanban.openCount', { count: b.open }) }])} onChange={(b) => show(b)} />}
        <Menu>
          <MenuTrigger className="icon btn" aria-label={t('kanban.boardMenu')}><Icon name="more" size={16} /></MenuTrigger>
          <MenuContent align="start">
            {board && <MenuItem onSelect={() => setForm('edit')}><Icon name="set" size={16} />{t('kanban.editBoard')}</MenuItem>}
            <MenuItem onSelect={() => setForm('new')}><Icon name="plus" size={16} />{t('kanban.newBoard')}</MenuItem>
            <MenuItem onSelect={() => setForm('import')}><Icon name="down" size={16} />{t('kanban.import.open')}</MenuItem>
          </MenuContent>
        </Menu>
        {board && !board.archived_at && <Button type="button" className="primary" onClick={() => setForm('card')}><Icon name="plus" size={16} />{t('kanban.newCard')}<kbd aria-hidden="true">C</kbd></Button>}
      </div>
      <Load q={q}>{() => (board
        ? <Chosen key={board.id} id={board.id} card={params.get('c')} open={(c, b) => show(b ?? board.id, c)} add={() => setForm('card')} adding={form === 'card'} closeForm={() => setForm(null)} openSession={() => go('/kanban/runs')} />
        : <Panel><div className="pad"><p className="m">{t('kanban.firstBoard')}</p><Button type="button" className="primary" onClick={() => setForm('new')}>{t('kanban.newBoard')}</Button></div></Panel>)}</Load>
      {(form === 'new' || (form === 'edit' && board)) && (
        <BoardForm board={form === 'edit' ? board : undefined} onClose={() => setForm(null)} done={(id) => { if (id) show(id); else { localStorage.removeItem(LAST); go('/kanban') } }} />
      )}
      {form === 'import' && <KanbanImport done={show} onClose={() => setForm(null)} />}
    </>
  )
}
