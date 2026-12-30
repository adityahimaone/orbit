import { type KeyboardEvent, useLayoutEffect, useRef, useState } from 'react'
import { call, tell, useAbout, useDoing } from './api'
import { useMac } from './care'
import { c } from './careWords'
import { matching } from './logic'
import type { View } from './types'
import { Field, Icon, type IconName, Trouble, useEscape } from './ui'
import { problem, w } from './words'

type Command = { id: string; icon: IconName; label: string; also?: string; run: () => Promise<unknown> }

/** The pages of Orbit on the web that are asked for most, in the words of its menu. */
const WEB: [string, keyof ReturnType<typeof w>['pages'], IconName][] = [['/', 'hub', 'home'], ['/today', 'today', 'today'], ['/kanban', 'boards', 'board'], ['/kanban/runs', 'runs', 'pulse'], ['/devices', 'devices', 'dev'], ['/apps', 'apps', 'pulse'], ['/costs', 'costs', 'coin'], ['/security', 'security', 'shield'], ['/passwords', 'passwords', 'key']]

export function Command({ view }: { view: View }) {
  const t = w(), care = c(), mac = useMac(false), s = view.settings
  const [about] = useAbout()
  const isMac = about?.os === 'macos' && !!mac, hasCare = !!mac && (about?.os === 'macos' || about?.os === 'windows')
  const [typed, setTyped] = useState('')
  const [at, setAt] = useState(0)
  const { error, run } = useDoing()
  const root = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = root.current!
    const watch = new ResizeObserver(() => tell('fit', { height: el.offsetHeight }))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  useEscape(() => tell('close'))

  const on = (module: string) => !s.off.includes(module)
  const page = (id: string, icon: IconName, label: string): Command => ({ id: `page.${id}`, icon, label: t.openPage(label), run: () => call('window', { page: id }) })
  const all: Command[] = [
    ...(on('capture') ? [{ id: 'card', icon: 'board' as const, label: t.newCard, run: () => call('capture') }] : []),
    ...(hasCare && on('care') ? [{ id: 'scan', icon: 'search' as const, label: t.scanJunk, also: care.clean, run: () => call('window', { page: 'clean' }) }] : []),
    ...(mac?.now.fans.length && on('fans') ? (['auto', 'quiet', 'balanced', 'cool', 'burst'] as const).map((mode) => ({
      id: `fan.${mode}`, icon: 'sync' as const, label: `${care.fans}: ${care.modes[mode]}`,
      run: () => (mode === 'auto' || mac.helper.running ? call('save', { settings: { ...s, fan: { ...s.fan, mode } } }) : call('window', { page: 'fans' })),
    })) : []),
    ...(hasCare ? [page('mac', 'pulse', care.mac), page('files', 'board', care.files), page('apps', 'plug', care.apps), page('tools', 'code', care.tools)] : []),
    ...(isMac ? [page('fans', 'sync', care.fans)] : []),
    page('dev', 'code', t.developer), page('rules', 'bell', t.rules), page('device', 'dev', t.computer), page('general', 'set', t.general),
    ...WEB.map(([to, key, icon]) => ({ id: `web${to}`, icon, label: t.openWeb(t.pages[key]), also: 'web orbit', run: () => call('go', { to }) })),
  ]
  const found = matching(all, typed)
  // What fits nothing can still be kept, as a card on the first board.
  const title = typed.trim(), board = view.snapshot?.today?.boards?.[0]?.id ?? ''
  if (title && on('capture')) found.push({ id: 'save', icon: 'board', label: t.saveAsCard(title), run: () => call('act', { op: 'card', args: { board, title, note: '', due: '', priority: 0 } }) })
  const picked = Math.min(at, found.length - 1)

  const go = (command: Command) => void run('run', async () => {
    await command.run()
    tell('close')
  })
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const next = (picked + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length
      setAt(next)
      document.getElementById(`cmd-${next}`)?.scrollIntoView({ block: 'nearest' })
    }
    if (e.key === 'Enter' && found[picked]) { e.preventDefault(); go(found[picked]) }
  }
  // No animation: it opens by a key, many times a day.
  return (
    <div className="command" ref={root} onKeyDown={keys}>
      <div className="write" data-tauri-drag-region>
        <Field label={t.commandBar} value={typed} hint={t.commandHint} aria-controls="commands" aria-activedescendant={found[picked] ? `cmd-${picked}` : undefined} onChange={(v) => { setTyped(v); setAt(0) }} />
        <Trouble text={error && problem(error)} />
      </div>
      <div role="listbox" id="commands" aria-label={t.commandBar}>
        {found.map((command, i) => (
          <button type="button" role="option" id={`cmd-${i}`} key={command.id} tabIndex={-1} aria-selected={i === picked} onMouseMove={() => setAt(i)} onClick={() => go(command)}>
            <Icon name={command.icon} size={16} /><span className="cut">{command.label}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
