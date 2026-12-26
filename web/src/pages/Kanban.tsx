import { useEffect, useMemo, useRef, useState } from 'react'
import { act, toast } from '../actions'
import { api, ApiError } from '../api'
import type { PageProps } from '../App'
import { number } from '../format'
import { t } from '../i18n'
import { startsOnMove, targetOf } from '../delegate'
import { said, startCard } from '../delegateRun'
import { canMove, type CardStatus, place, statuses } from '../kanban'
import { reload, useLive, useQuick } from '../live'
import { type Card, KanbanColumn } from '../parts/KanbanColumn'
import { KanbanDetail } from '../parts/KanbanDetail'
import { BoardForm, CardForm } from '../parts/KanbanForms'
import { KanbanImport } from '../parts/KanbanImport'
import { stageParts } from '../parts/summaries'
import type { KanbanBoards, KanbanView } from '../types'
import { Button } from '../ui/button'
import { SearchBox } from '../ui/form'
import { Icon } from '../ui/icons'
import { Card as Panel, Empty, Load, PageHeader, Status } from '../ui/kit'
import { Picker } from '../ui/picker'
import { Scroll } from '../ui/scroll'
import { Segments } from '../ui/plot'

const LAST = 'orbit.board'
type Move = { id: string; to: CardStatus; before: string | null }

function Board({ view, card, open }: { view: KanbanView; card: string | null; open: (id: string | null) => void }) {
  const [text, setText] = useState('')
  const [label, setLabel] = useState('')
  const [priority, setPriority] = useState('')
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
  const match = (c: Card) => (!q || [c.title, ...c.labels].some((v) => v.toLowerCase().includes(q))) && (!wanted || c.labels.includes(wanted)) && (!priority || c.priority === Number(priority))
  const visible = cards.filter(match)
  const held = dragged ? all.get(dragged) : undefined
  return (
    <>
      {readOnly && <p className="banner">{t('kanban.archivedNote')}</p>}
      <div className="row kfilters">
        <SearchBox label={t('kanban.find')} placeholder={t('kanban.findHint')} value={text} onChange={setText} />
        {!!labels.length && <Picker label={t('kanban.label')} hideLabel value={wanted} options={[['', t('kanban.anyLabel')] as const, ...labels.map((l) => [l, l] as const)]} onChange={setLabel} />}
        <Picker label={t('kanban.priority')} hideLabel value={priority} options={[['', t('kanban.anyPriority')] as const, ...(['3', '2', '1'] as const).map((l) => [l as string, t(`kanban.level.p${l}`)] as const)]} onChange={setPriority} />
      </div>
      {visible.length > 0 && (
        <Panel title={t('kanban.viz.flow')} note={t('kanban.viz.flowNote', { count: visible.length })}>
          <div className="pageviz"><Segments parts={stageParts(visible)} label={t('kanban.viz.flowAria', { count: visible.length })} /></div>
        </Panel>
      )}
      <div className="edges" ref={edges}><Scroll label={t('kanban.columns')} axis="horizontal" className="kboard">
        {statuses.map((s) => {
          const column = visible.filter((c) => c.status === s)
          return (
            <KanbanColumn
              key={s} board={view.board.id} status={s} all={all} readOnly={readOnly} dragged={dragged} open={open} onDrag={setDragged}
              // Finished cards pile up, so the latest one is on top.
              cards={s === 'done' ? column.sort((a, b) => b.updated_at - a.updated_at) : column}
              accepts={!!held && canMove(held.mode, held.status, s) && !(s === 'done' && held.status === s)}
              onDrop={(before) => { if (dragged && before !== dragged) void move(dragged, s, s === 'done' ? null : before); setDragged(null) }}
            />
          )
        })}
      </Scroll></div>
      {card && <KanbanDetail id={card} cards={cards} open={open} move={move} readOnly={readOnly} onClose={() => open(null)} />}
    </>
  )
}

function Chosen({ id, card, open }: { id: string; card: string | null; open: (id: string | null) => void }) {
  return <Load q={useLive<KanbanView>(`/api/m/kanban/boards/${id}`)}>{(view) => <Board view={view} card={card} open={open} />}</Load>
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
      <PageHeader title={t('nav.boards')} lead={t('kanban.lead')}>
        {board && <Picker label={t('kanban.board')} hideLabel value={board.id} options={boards.map((b) => [b.id, `${b.emoji} ${b.name}${b.archived_at ? ` (${t('kanban.archived')})` : ''}`.trim()] as const)} onChange={(b) => show(b)} />}
        {board && <Button type="button" className="icon btn" aria-label={t('kanban.editBoard')} onClick={() => setForm('edit')}><Icon name="set" size={16} /></Button>}
        <Button type="button" className="btn" onClick={() => setForm('import')}>{t('kanban.import.open')}</Button>
        <Button type="button" className="btn" onClick={() => setForm('new')}>{t('kanban.newBoard')}</Button>
        {board && !board.archived_at && <Button type="button" className="primary" onClick={() => setForm('card')}><Icon name="plus" size={16} />{t('kanban.newCard')}</Button>}
      </PageHeader>
      <Load q={q}>{() => (board ? <Chosen key={board.id} id={board.id} card={params.get('c')} open={(c) => show(board.id, c)} /> : <Panel><Empty>{t('kanban.firstBoard')}</Empty></Panel>)}</Load>
      {(form === 'new' || (form === 'edit' && board)) && (
        <BoardForm board={form === 'edit' ? board : undefined} onClose={() => setForm(null)} done={(id) => { if (id) show(id); else { localStorage.removeItem(LAST); go('/kanban') } }} />
      )}
      {form === 'import' && <KanbanImport done={show} onClose={() => setForm(null)} />}
      {form === 'card' && board && <CardForm board={board.id} onClose={() => setForm(null)} />}
    </>
  )
}
