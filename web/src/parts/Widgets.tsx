import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { t } from '../i18n'
import { move, nextSize, restore, type Widget } from '../layout'
import { Icon } from '../ui/icons'
import { Button } from '../ui/button'

const KEY = 'orbit.layout.v2'

export type Body = { title: string; source: string; body: (w: Widget) => ReactNode }

/** Drag by the handle, or use arrows and buttons (WCAG 2.5.7). */
export function Widgets({ defaults, items, edit }: { defaults: Widget[]; items: Record<string, Body>; edit: boolean }) {
  const [list, setList] = useState<Widget[]>(() => restore(localStorage.getItem(KEY), defaults))
  const [drag, setDrag] = useState('')
  const [say, setSay] = useState('')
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
  // Cards slide from their old place to the new one.
  useLayoutEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    for (const c of cards()) {
      const a = before.current.get(c.dataset.w!), b = c.getBoundingClientRect()
      if (a && (a.left !== b.left || a.top !== b.top)) c.animate([{ transform: `translate(${a.left - b.left}px, ${a.top - b.top}px)` }, { transform: 'none' }], { duration: 180, easing: 'cubic-bezier(0.23,1,0.32,1)' })
    }
    before.current.clear()
  }, [list])

  const shown = list.filter((w) => !w.hidden && items[w.id])
  const hidden = list.filter((w) => w.hidden && items[w.id])
  const at = (id: string) => current.current.findIndex((w) => w.id === id)
  const step = (id: string, by: number) => {
    const next = shown[shown.findIndex((w) => w.id === id) + by]
    if (next) save(move(current.current, at(id), at(next.id)), t('widget.moved', { title: items[id].title }))
  }
  const patch = (id: string, f: (w: Widget) => Widget, message: string) => save(current.current.map((w) => (w.id === id ? f(w) : w)), message)

  const down = (id: string) => (e: PointerEvent) => {
    if (e.button) return
    e.preventDefault()
    setDrag(id)
    let last = 0
    const over = (m: globalThis.PointerEvent) => {
      if (m.timeStamp - last < 160) return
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
  const keys = (id: string) => (e: KeyboardEvent) => {
    const by = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key]
    if (by) { e.preventDefault(); step(id, by) }
  }

  return (
    <section aria-label={t('widget.region')} className="widgets">
      {edit && (
        <div className="row tools">
          <span>{t('widget.add')}</span>
          {hidden.map((w) => <Button key={w.id} type="button" className="dashed" onClick={() => patch(w.id, (x) => ({ ...x, hidden: false }), t('widget.added', { title: items[w.id].title }))}><Icon name="plus" size={15} />{items[w.id].title}</Button>)}
          {!hidden.length && <span className="m">{t('widget.allAdded')}</span>}
          <span className="grow" />
          <Button type="button" className="btn" onClick={() => save(defaults.map((w) => ({ ...w })), t('widget.resetDone'))}>{t('widget.reset')}</Button>
        </div>
      )}
      <div className={`wgrid${edit ? ' editing' : ''}`} ref={grid}>
        {shown.map((w) => {
          const { title, source, body } = items[w.id]
          return (
            <article key={w.id} data-w={w.id} className={`card widget w${w.w} h${w.h}${drag === w.id ? ' dragging' : ''}`} aria-label={title}>
              <header>
                <div><h3>{title}</h3><p className="m">{source}</p></div>
                {edit && <Button type="button" className="icon grip" aria-label={t('widget.drag', { title })} onPointerDown={down(w.id)} onKeyDown={keys(w.id)}><Icon name="grip" /></Button>}
              </header>
              <div className="well wbody">{body(w)}</div>
              {edit && (
                <div className="wtools">
                  <Button type="button" className="icon" aria-label={t('widget.earlier', { title })} onClick={() => step(w.id, -1)}><Icon name="left" size={16} /></Button>
                  <Button type="button" className="icon" aria-label={t('widget.later', { title })} onClick={() => step(w.id, 1)}><Icon name="right" size={16} /></Button>
                  <Button type="button" className="icon" aria-label={t('widget.resize', { title })} onClick={() => patch(w.id, nextSize, t('widget.resized', { title }))}><Icon name="size" size={16} /></Button>
                  <Button type="button" className="icon" aria-label={t('widget.hide', { title })} onClick={() => patch(w.id, (x) => ({ ...x, hidden: true }), t('widget.hidden', { title }))}><Icon name="x" size={16} /></Button>
                </div>
              )}
            </article>
          )
        })}
      </div>
      <p className="sr" role="status">{say}</p>
    </section>
  )
}
