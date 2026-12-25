import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/react/menu'
import { lazy, Suspense, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { groupOf } from '../groups'
import { t } from '../i18n'
import { move, restore, setSize, sizesOf, type SizePreset, type Widget } from '../layout'
import { Button } from '../ui/button'
import { Brand } from '../ui/brand'
import { Icon, type IconName } from '../ui/icons'
import { Look } from '../ui/plot'

const KEY = 'orbit.layout.v2'
const WidgetSettings = lazy(() => import('./WidgetSettings'))

export type Body = {
  title: string
  source: string
  icon?: IconName
  /** The service this widget reads from, when it is one with a logo. It replaces the icon. */
  brand?: string
  tone?: 'danger' | 'warn' | 'ok'
  badge?: ReactNode
  body: (setSource: (s: string) => void) => ReactNode
}

/** The sizes a widget offers, as menu rows. */
function SizeItems({ w, onSize }: { w: Widget; onSize: (preset: SizePreset) => void }) {
  return (
    <>
      <p className="wsizemenu-head">{t('widget.sizeLabel')}</p>
      {sizesOf(w.id).map((preset) => (
        <MenuItem key={preset.key} data-active={w.w === preset.w && w.h === preset.h ? '' : undefined} onSelect={() => onSize(preset)}>
          <span className="wsize-glyph" data-cols={preset.w} data-rows={preset.h} aria-hidden="true" />
          <span>{t(`widget.sizes.${preset.key}`)}</span>
          <span className="wsize-dim">{`${preset.w}×${preset.h}`}</span>
        </MenuItem>
      ))}
    </>
  )
}

function WidgetCard({
  w,
  item,
  edit,
  dragging,
  isFirst,
  isLast,
  onDragDown,
  onKeyMove,
  onStep,
  onSize,
  onSettings,
  onHide,
}: {
  w: Widget
  item: Body
  edit: boolean
  dragging: boolean
  isFirst: boolean
  isLast: boolean
  onDragDown: (e: PointerEvent<HTMLButtonElement>) => void
  onKeyMove: (e: KeyboardEvent<HTMLButtonElement>) => void
  onStep: (by: number) => void
  onSize: (preset: SizePreset) => void
  onSettings: () => void
  onHide: () => void
}) {
  const [liveSource, setLiveSource] = useState('')
  const { source, icon, brand, tone, badge, body } = item
  const title = w.title?.trim() || item.title

  return (
    <article
      id={`widget-${w.id}`}
      data-w={w.id}
      data-tone={tone}
      data-group={groupOf(w.id)}
      className={`card widget w${w.w} h${w.h}${dragging ? ' dragging' : ''}`}
      aria-label={title}
    >
      <header className="whead">
        {(brand || icon) && <span className="wicon" aria-hidden="true">{brand ? <Brand app={brand} mark /> : <Icon name={icon!} size={15} />}</span>}
        <div>
          <h3>{title}</h3>
          <p className="m">{liveSource || source}</p>
        </div>
        {badge && <div className="wbadge">{badge}</div>}
        {!edit && (
          <Menu>
            <MenuTrigger className="icon wsizebtn" aria-label={t('widget.options', { title })}>
              <Icon name="size" size={15} />
            </MenuTrigger>
            <MenuContent align="end" className="wsizemenu">
              <SizeItems w={w} onSize={onSize} />
              <MenuItem onSelect={onSettings}>
                <Icon name="set" size={15} />
                <span>{t('widget.settings.open')}</span>
              </MenuItem>
            </MenuContent>
          </Menu>
        )}
        {edit && (
          <Button
            type="button"
            className="icon grip"
            aria-label={t('widget.drag', { title })}
            onPointerDown={onDragDown}
            onKeyDown={onKeyMove}
          >
            <Icon name="grip" />
          </Button>
        )}
      </header>
      <div className="well wbody">
        <Look.Provider value={w}>{body(setLiveSource)}</Look.Provider>
      </div>
      {edit && (
        <div className="wtools">
          <Button
            type="button"
            className="icon"
            disabled={isFirst}
            aria-label={t('widget.earlier', { title })}
            onClick={() => onStep(-1)}
          >
            <Icon name="left" size={16} />
          </Button>
          <Button
            type="button"
            className="icon"
            disabled={isLast}
            aria-label={t('widget.later', { title })}
            onClick={() => onStep(1)}
          >
            <Icon name="right" size={16} />
          </Button>
          <Menu>
            <MenuTrigger className="wsizenow" aria-label={t('widget.resize', { title })}>
              {`${w.w}×${w.h}`}
              <Icon name="down" size={14} />
            </MenuTrigger>
            <MenuContent align="center" className="wsizemenu">
              <SizeItems w={w} onSize={onSize} />
            </MenuContent>
          </Menu>
          <Button type="button" className="icon wsettings" aria-label={t('widget.settings.openFor', { title })} onClick={onSettings}>
            <Icon name="set" size={16} />
          </Button>
          <Button
            type="button"
            className="icon"
            aria-label={t('widget.hide', { title })}
            onClick={onHide}
          >
            <Icon name="x" size={16} />
          </Button>
        </div>
      )}
    </article>
  )
}

/** Drag by the handle, or use arrows and buttons (WCAG 2.5.7). */
export function Widgets({ defaults, items, edit }: { defaults: Widget[]; items: Record<string, Body>; edit: boolean }) {
  const [list, setList] = useState<Widget[]>(() => restore(localStorage.getItem(KEY), defaults))
  const [drag, setDrag] = useState('')
  const [say, setSay] = useState('')
  const [setting, setSetting] = useState('')
  const grid = useRef<HTMLDivElement>(null)
  const before = useRef(new Map<string, DOMRect>())
  const current = useRef(list)
  current.current = list

  const cards = () => [...(grid.current?.querySelectorAll<HTMLElement>('[data-w]') ?? [])]
  const save = (next: Widget[], message = '') => {
    before.current = new Map(cards().map((c) => [c.dataset.w!, c.getBoundingClientRect()]))
    current.current = next
    setList(next)
    setSay(message)
    localStorage.setItem(KEY, JSON.stringify(next))
  }

  // Cards glide from their old place to the new one (150ms --out, skipped under reduced motion).
  useLayoutEffect(() => {
    if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return
    for (const c of cards()) {
      const a = before.current.get(c.dataset.w!)
      const b = c.getBoundingClientRect()
      if (a && (a.left !== b.left || a.top !== b.top)) {
        c.animate(
          [{ transform: `translate(${a.left - b.left}px, ${a.top - b.top}px)` }, { transform: 'none' }],
          { duration: 150, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' },
        )
      }
    }
    before.current.clear()
  }, [list])

  const nameOf = (w: Widget): string => w.title?.trim() || items[w.id].title
  const shown = list.filter((w) => !w.hidden && items[w.id])
  const hidden = list.filter((w) => w.hidden && items[w.id])
  const editing = shown.find((w) => w.id === setting)
  const at = (id: string) => current.current.findIndex((w) => w.id === id)
  const step = (id: string, by: number) => {
    const idx = shown.findIndex((w) => w.id === id)
    const target = shown[Math.max(0, Math.min(shown.length - 1, idx + by))]
    if (target && target.id !== id) {
      save(move(current.current, at(id), at(target.id)), t('widget.moved', { title: nameOf(current.current[at(id)]) }))
    }
  }
  const jump = (id: string, edge: 'first' | 'last') => {
    const target = edge === 'first' ? shown[0] : shown[shown.length - 1]
    if (target && target.id !== id) {
      save(move(current.current, at(id), at(target.id)), t('widget.moved', { title: nameOf(current.current[at(id)]) }))
    }
  }
  const patch = (id: string, f: (w: Widget) => Widget, message: string) =>
    save(current.current.map((w) => (w.id === id ? f(w) : w)), message)

  const down = (id: string) => (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button) return
    e.preventDefault()
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch { /* ignore unsupported capture */ }
    setDrag(id)
    let last = 0
    const over = (m: globalThis.PointerEvent) => {
      if (m.timeStamp - last < 150) return
      const hit = cards().find((c) => {
        const r = c.getBoundingClientRect()
        return c.dataset.w !== id && m.clientX > r.left && m.clientX < r.right && m.clientY > r.top && m.clientY < r.bottom
      })
      if (!hit) return
      last = m.timeStamp
      save(move(current.current, at(id), at(hit.dataset.w!)))
    }
    const up = () => {
      removeEventListener('pointermove', over)
      removeEventListener('pointerup', up)
      removeEventListener('pointercancel', up)
      setDrag('')
    }
    addEventListener('pointermove', over)
    addEventListener('pointerup', up)
    addEventListener('pointercancel', up)
  }

  const keys = (id: string) => (e: KeyboardEvent<HTMLButtonElement>) => {
    const by = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key]
    if (by) {
      e.preventDefault()
      step(id, by)
    } else if (e.key === 'Home') {
      e.preventDefault()
      jump(id, 'first')
    } else if (e.key === 'End') {
      e.preventDefault()
      jump(id, 'last')
    }
  }

  return (
    <section aria-label={t('widget.region')} className="widgets">
      {edit && (
        <div className="row tools">
          <span>{t('widget.add')}</span>
          {hidden.map((w) => (
            <Button
              key={w.id}
              type="button"
              className="dashed"
              onClick={() => patch(w.id, (x) => ({ ...x, hidden: false }), t('widget.added', { title: nameOf(w) }))}
            >
              <Icon name="plus" size={15} />
              {nameOf(w)}
            </Button>
          ))}
          {!hidden.length && <span className="m">{t('widget.allAdded')}</span>}
          <span className="grow" />
          <Button type="button" className="btn" onClick={() => save(defaults.map((w) => ({ ...w })), t('widget.resetDone'))}>
            {t('widget.reset')}
          </Button>
        </div>
      )}
      <div className={`wgrid${edit ? ' editing' : ''}`} ref={grid}>
        {shown.map((w, idx) => (
          <WidgetCard
            key={w.id}
            w={w}
            item={items[w.id]}
            edit={edit}
            dragging={drag === w.id}
            isFirst={idx === 0}
            isLast={idx === shown.length - 1}
            onDragDown={down(w.id)}
            onKeyMove={keys(w.id)}
            onStep={(by) => step(w.id, by)}
            onSize={(p) => patch(w.id, (x) => setSize(x, p.w, p.h), t('widget.resizedTo', { title: nameOf(w), size: t(`widget.sizes.${p.key}`) }))}
            onSettings={() => setSetting(w.id)}
            onHide={() => patch(w.id, (x) => ({ ...x, hidden: true }), t('widget.hidden', { title: nameOf(w) }))}
          />
        ))}
      </div>
      {editing && (
        <Suspense fallback={null}>
          <WidgetSettings
            w={editing}
            title={items[editing.id].title}
            onChange={(next) => patch(next.id, () => next, '')}
            onClose={() => {
              setSetting('')
              // The menu row that opened the dialog is gone, so focus goes back to the button of the widget.
              requestAnimationFrame(() => document.querySelector<HTMLElement>(`#widget-${editing.id} :is(.wsizebtn,.wsettings)`)?.focus())
            }}
          />
        </Suspense>
      )}
      <p className="sr" role="status">{say}</p>
    </section>
  )
}
