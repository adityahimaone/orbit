import { useState, type DragEvent, type ReactNode } from 'react'
import { move, restore, type Widget } from '../layout'

const KEY = 'orbit.layout'

/** Reorder, resize and hide. Every drag action also has a button (WCAG 2.5.7). */
export function Widgets({ items }: { items: Record<string, { title: string; body: ReactNode }> }) {
  const ids = Object.keys(items)
  const [list, setList] = useState<Widget[]>(() => restore(localStorage.getItem(KEY), ids))
  const [edit, setEdit] = useState(false)
  const [drag, setDrag] = useState('')

  const save = (next: Widget[]) => { setList(next); localStorage.setItem(KEY, JSON.stringify(next)) }
  const patch = (id: string, p: Partial<Widget>) => save(list.map((w) => (w.id === id ? { ...w, ...p } : w)))
  const at = (id: string) => list.findIndex((w) => w.id === id)
  const over = (id: string) => (e: DragEvent) => {
    if (!drag) return
    e.preventDefault()
    if (drag !== id) save(move(list, at(drag), at(id)))
  }
  const hidden = list.filter((w) => w.hidden)

  return (
    <section aria-label="Widget" className="widgets">
      <div className="row tools">
        {edit && hidden.map((w) => <button key={w.id} className="btn" onClick={() => patch(w.id, { hidden: false })}>Tambah {items[w.id].title}</button>)}
        <button className="btn end" aria-pressed={edit} onClick={() => setEdit(!edit)}>{edit ? 'Selesai' : 'Atur widget'}</button>
      </div>
      <div className="grid">
        {list.filter((w) => !w.hidden).map((w) => (
          <article key={w.id} className={`card${w.wide ? ' wide' : ''}${drag === w.id ? ' dragging' : ''}`} draggable={edit}
            onDragStart={(e) => { e.dataTransfer.setData('text/plain', w.id); setDrag(w.id) }} onDragOver={over(w.id)} onDragEnd={() => setDrag('')}>
            <h2>{items[w.id].title}</h2>
            {items[w.id].body}
            {edit && (
              <div className="row edit">
                <button className="btn" aria-label={`Pindahkan ${items[w.id].title} ke depan`} onClick={() => save(move(list, at(w.id), at(w.id) - 1))}>Naik</button>
                <button className="btn" aria-label={`Pindahkan ${items[w.id].title} ke belakang`} onClick={() => save(move(list, at(w.id), at(w.id) + 1))}>Turun</button>
                <button className="btn" onClick={() => patch(w.id, { wide: !w.wide })}>{w.wide ? 'Kecilkan' : 'Lebarkan'}</button>
                <button className="btn" onClick={() => patch(w.id, { hidden: true })}>Sembunyikan</button>
              </div>
            )}
          </article>
        ))}
      </div>
    </section>
  )
}
