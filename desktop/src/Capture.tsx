import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { call, on as heard, tell, useAbout, useDoing } from './api'
import { cardPath, dueDays } from './logic'
import type { View } from './types'
import { Button, Choice, Field, Icon, IconButton, Kbd, Trouble, useEscape } from './ui'
import { dayName, problem, w } from './words'

export function Capture({ view }: { view: View }) {
  const t = w()
  const boards = view.snapshot?.today?.boards ?? []
  const [title, setTitle] = useState('')
  const [note, setNote] = useState('')
  const [from, setFrom] = useState<'copied' | 'selected'>('copied')
  const [board, setBoard] = useState('')
  const [due, setDue] = useState('')
  const [priority, setPriority] = useState(0)
  const [part, show] = useState<'board' | 'due' | 'priority' | ''>('')
  const [saved, setSaved] = useState('')
  const { busy, error, run, clear } = useDoing()
  const [about] = useAbout()
  const root = useRef<HTMLFormElement>(null)
  useLayoutEffect(() => {
    const el = root.current!
    const watch = new ResizeObserver(() => tell('fit', { height: el.offsetHeight }))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  // The key was pressed with text selected. What is already in the note is not thrown away.
  useEffect(() => {
    const take = () => { call<string | null>('picked').then((text) => { if (text) { setNote((n) => n || text); setFrom('selected') } }, () => {}) }
    take()
    return heard('picked', take)
  }, [])
  useEscape(() => (part ? show('') : tell('close')))

  const on = board || boards[0]?.id || ''
  const save = (hand: boolean) => {
    if (!title.trim() || saved) return
    void run('save', async () => {
      const r = await call<{ id?: string; queued?: boolean }>('act', { op: 'card', args: { board: on, title: title.trim(), note, due, priority } })
      setSaved(r.queued ? t.kept : t.saved)
      if (hand && r.id) tell('go', { to: cardPath(on, r.id) })
      setTimeout(() => tell('close'), r.queued ? 1800 : 700)
    })
  }
  const paste = async () => {
    const got = { text: '' }
    if (await run('paste', async () => { got.text = await call<string>('clipboard') })) { setNote(got.text); setFrom('copied') }
  }
  const keys = (e: KeyboardEvent) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(true) } }
  const days = dueDays()
  const dueText = (d: string) => (!d ? t.noDate : d === days[0] ? t.today : d === days[1] ? t.tomorrow : dayName(d))
  const picker = (id: typeof part, icon: 'board' | 'ren' | 'flag', label: string, value: string) => (
    <Button icon={icon} aria-expanded={part === id} aria-label={`${label}: ${value}`} onClick={() => show(part === id ? '' : id)}><span className="cut">{value}</span><Icon name="down" size={13} /></Button>
  )
  return (
    <form className="capture" ref={root} onKeyDown={keys} onSubmit={(e) => { e.preventDefault(); save(false) }}>
      <div className="write" data-tauri-drag-region>
        <Field label={t.newCard} value={title} hint={t.titleHint} onChange={(v) => { setTitle(v); clear() }} />
        {note && <div className="clip"><Icon name="copy" size={16} /><div className="words"><div className="lines">{note}</div><div className="n">{t[from]}</div></div><IconButton label={t.leaveOut} icon="x" onClick={() => setNote('')} /></div>}
        <div className="acts">
          {picker('board', 'board', t.boardPick, boards.find((b) => b.id === on)?.name ?? t.firstBoard)}
          {picker('due', 'ren', t.due, dueText(due))}
          {picker('priority', 'flag', t.priority, t.level[priority])}
          {!note && <Button icon="copy" tone="ghost" busy={busy === 'paste'} onClick={paste}>{t.paste}</Button>}
        </div>
        {part === 'board' && boards.length > 0 && <Choice wrap label={t.boardPick} value={on} options={boards.map((b) => ({ id: b.id, label: b.name }))} onPick={setBoard} />}
        {part === 'due' && <Choice wrap label={t.due} value={due} options={['', ...days].map((d) => ({ id: d, label: dueText(d) }))} onPick={setDue} />}
        {part === 'priority' && <Choice wrap label={t.priority} value={priority} options={t.level.map((l, i) => ({ id: i, label: l }))} onPick={setPriority} />}
        <Trouble text={error && problem(error)} />
      </div>
      <footer>
        {saved ? <span className="saved" role="status"><Icon name="okay" size={16} />{saved}</span> : <><span><Kbd keys="esc" /> {t.esc}</span><span><Kbd keys={about?.os === 'macos' ? '⌘ ↵' : 'Ctrl ↵'} /> {t.saveHand}</span></>}
        <span className="fill" />
        <Button tone="primary" type="submit" busy={busy === 'save'} disabled={!title.trim() || !!saved}>{t.save} <span aria-hidden="true">↵</span></Button>
      </footer>
    </form>
  )
}
