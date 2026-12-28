// One shell in the panel, through the computer that runs ssh. Loads only when one is opened.
import '@xterm/xterm/css/xterm.css'
import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import { useEffect, useRef, useState } from 'react'
import { t } from '../i18n'
import { Button } from '../ui/button'

// Keys that a phone keyboard lacks. Their names are printed on keyboards in every language.
const KEYS = [['Esc', '\x1b'], ['Tab', '\t'], ['Ctrl C', '\x03'], ['Ctrl D', '\x04'], ['↑', '\x1b[A'], ['↓', '\x1b[B'], ['←', '\x1b[D'], ['→', '\x1b[C'], ['|', '|'], ['~', '~']] as const

const toBase64 = (s: string) => btoa(Array.from(new TextEncoder().encode(s), (b) => String.fromCharCode(b)).join(''))
const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

export default function Pane({ machine, ticket, shown, onEnd }: { machine: string; ticket: string; shown: boolean; onEnd: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const type = useRef<(s: string) => void>(() => {})
  const [ended, setEnded] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const focus = useRef<() => void>(() => {})
  const done = useRef(onEnd)
  done.current = onEnd
  useEffect(() => {
    const term = new Terminal({ fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--mono') || 'monospace', fontSize: 13, cursorBlink: true, scrollback: 5000 })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(box.current!)
    // A panel that is minimized has no height to measure.
    const size = () => { if (box.current!.clientHeight > 20) fit.fit() }
    size()
    focus.current = () => term.focus()
    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/terminal/${machine}?ticket=${ticket}&cols=${term.cols}&rows=${term.rows}`
    const ws = new WebSocket(url)
    let why = ''
    const say = (m: object) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)) }
    type.current = (s) => { say({ d: toBase64(s) }); term.focus() }
    ws.onopen = () => setOpen(true)
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data) as { d?: string; x?: string }
      if (m.d) term.write(fromBase64(m.d))
      else if (m.x !== undefined) why = m.x
    }
    ws.onclose = () => { setEnded(why); done.current() }
    const input = term.onData((s) => say({ d: toBase64(s) }))
    const resized = term.onResize(({ cols, rows }) => say({ r: [cols, rows] }))
    const watch = new ResizeObserver(size)
    watch.observe(box.current!)
    term.focus()
    return () => { watch.disconnect(); input.dispose(); resized.dispose(); ws.onclose = null; ws.close(); term.dispose() }
  }, [machine, ticket])
  useEffect(() => { if (shown) focus.current() }, [shown])
  return (
    <div className={`termpane${shown ? ' on' : ''}`}>
      <div className="shellbox" ref={box} />
      {!open && ended === null && <p className="m" role="status">{t('net.term.opening')}</p>}
      {ended !== null && <p className="m" role="status">{t('net.term.ended')}{ended && `: ${ended}`}</p>}
      <div className="row shellkeys">
        {KEYS.map(([label, key]) => <Button key={label} type="button" className="btn small" disabled={ended !== null} onClick={() => type.current(key)}>{label}</Button>)}
      </div>
    </div>
  )
}
