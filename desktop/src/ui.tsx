// The parts of the pages. Native elements are used only here.
import { type ButtonHTMLAttributes, type KeyboardEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Icon, type IconName } from '../../web/src/ui/icons'
import { w } from './words'
export { Icon, type IconName }

type Tone = 'primary' | 'plain' | 'danger' | 'ghost'
type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone; icon?: IconName; busy?: boolean; small?: boolean }

export const Button = ({ tone = 'plain', icon, busy, small, className = '', children, disabled, ...rest }: ButtonProps) => (
  <button type="button" className={`b ${tone}${small ? ' small' : ''} ${className}`} disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>
    {icon && <Icon name={icon} size={15} />}{children}
  </button>
)

export const IconButton = ({ label, icon, ...rest }: { label: string; icon: IconName } & ButtonHTMLAttributes<HTMLButtonElement>) => (
  <button type="button" className="b ghost ib" aria-label={label} {...rest}><Icon name={icon} size={17} /></button>
)

/** A round button with only an icon. Its name is shown after the pointer rested on it. */
export const RoundButton = ({ label, icon, primary, ...rest }: { label: string; icon: IconName; primary?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) => (
  <button type="button" className={`b round ${primary ? 'primary' : 'plain'}`} aria-label={label} {...rest}><Icon name={icon} size={15} /></button>
)

/** A number on a line. It is handed over when it is let go, not on the way. */
export function Slider({ label, value, min, max, step, words, onPick }: { label: string; value: number; min: number; max: number; step: number; words: (n: number) => string; onPick: (n: number) => void }) {
  const [held, hold] = useState<number | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const fit = (n: number) => Math.min(max, Math.max(min, Math.round(n / step) * step))
  const now = held ?? fit(value), part = (now - min) / Math.max(1, max - min)
  const read = (x: number) => { const r = root.current!.getBoundingClientRect(); return fit(min + ((x - r.left - 8) / (r.width - 16)) * (max - min)) }
  const wait = useRef(0)
  // The keys come one after the other, so only where they stop is handed over.
  const keys = (e: KeyboardEvent) => {
    const to = { ArrowRight: now + step, ArrowUp: now + step, ArrowLeft: now - step, ArrowDown: now - step, PageUp: now + step * 5, PageDown: now - step * 5, Home: min, End: max }[e.key]
    if (to === undefined) return
    e.preventDefault()
    const next = fit(to)
    hold(next)
    clearTimeout(wait.current)
    wait.current = window.setTimeout(() => { onPick(next); hold(null) }, 400)
  }
  useEffect(() => () => clearTimeout(wait.current), [])
  return (
    <div className="slider">
      <div ref={root} role="slider" tabIndex={0} aria-label={label} aria-valuemin={min} aria-valuemax={max} aria-valuenow={now} aria-valuetext={words(now)} onKeyDown={keys}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); hold(read(e.clientX)) }}
        onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) hold(read(e.clientX)) }}
        onPointerUp={(e) => { onPick(read(e.clientX)); hold(null) }} onPointerCancel={() => hold(null)}>
        <span className="rail"><i style={{ transform: `scaleX(${part})` }} /></span><span className="thumb" style={{ left: `calc(8px + (100% - 16px) * ${part})` }} />
      </div>
      <span className="num">{words(now)}</span>
    </div>
  )
}

/** Asks once more in place, and forgets after a few seconds. */
export function Sure({ label, sure, onYes, ...rest }: { label: string; sure: string; onYes: () => void } & Omit<ButtonProps, 'onClick'>) {
  const [armed, arm] = useState(false)
  useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => arm(false), 4000)
    return () => clearTimeout(t)
  }, [armed])
  return <Button tone="danger" {...rest} onClick={() => { if (armed) onYes(); arm(!armed) }}><span aria-live="polite">{armed ? sure : label}</span></Button>
}

export type Entry = { label: string; icon?: IconName; on?: boolean; run: () => void }

/** A menu, or with `value` a picker. It stays inside the window, whichever way there is room. */
export function Menu({ label, value, icon, items }: { label: string; value?: string; icon?: IconName; items: Entry[] }) {
  const [open, set] = useState(false)
  const root = useRef<HTMLSpanElement>(null), list = useRef<HTMLDivElement>(null)
  const id = useId()
  const close = (focus = true) => { set(false); if (focus) root.current?.querySelector('button')?.focus() }
  useLayoutEffect(() => {
    const el = list.current, from = root.current?.getBoundingClientRect()
    if (!open || !el || !from) return
    const { offsetHeight: h, offsetWidth: wide } = el
    const below = from.bottom + 4 + h <= innerHeight - 8
    el.style.top = `${below ? from.bottom + 4 : Math.max(8, from.top - 4 - h)}px`
    el.style.left = `${Math.max(8, Math.min(value === undefined ? from.right - wide : from.left, innerWidth - wide - 8))}px`
    ;(el.querySelector<HTMLElement>('[aria-checked=true]') ?? el.querySelector<HTMLElement>('button'))?.focus()
  }, [open, items.length, value])
  useEffect(() => {
    if (!open) return
    const out = (e: Event) => { if (!root.current?.contains(e.target as Node)) close(false) }
    addEventListener('pointerdown', out)
    addEventListener('scroll', out, true)
    return () => { removeEventListener('pointerdown', out); removeEventListener('scroll', out, true) }
  }, [open])
  const keys = (e: KeyboardEvent) => {
    if (!open) return
    const all = [...(list.current?.querySelectorAll('button') ?? [])], at = all.indexOf(document.activeElement as HTMLButtonElement)
    const to = { ArrowDown: at + 1, ArrowUp: at - 1 + all.length, Home: 0, End: all.length - 1 }[e.key]
    if (to !== undefined) { e.preventDefault(); all[to % all.length]?.focus() }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() }
    else if (e.key === 'Tab') close(false)
  }
  const role = value === undefined ? 'menuitem' : 'menuitemradio'
  return (
    <span className="menu" ref={root} onKeyDown={keys}>
      {value === undefined
        ? <IconButton label={label} icon="more" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => set(!open)} />
        : <Button icon={icon} aria-label={`${label}: ${value}`} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => set(!open)}><span className="cut">{value}</span><Icon name="down" size={13} /></Button>}
      {open && (
        <div className="pop-list" role="menu" id={id} aria-label={label} ref={list}>
          {items.map((i) => (
            <button key={i.label} type="button" role={role} aria-checked={value === undefined ? undefined : !!i.on} tabIndex={-1} onClick={() => { close(); i.run() }}>
              {value !== undefined ? <span className="tick">{i.on && <Icon name="check" size={15} />}</span> : i.icon && <Icon name={i.icon} size={15} />}<span className="cut">{i.label}</span>
            </button>
          ))}
        </div>
      )}
    </span>
  )
}

/** One of a few, all in view. Arrow keys move between them. */
export function Choice<T extends string | number>({ label, value, options, onPick, wrap }: { label: string; value: T; options: { id: T; label: ReactNode }[]; onPick: (v: T) => void; wrap?: boolean }) {
  const root = useRef<HTMLDivElement>(null)
  const keys = (e: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
    if (!step) return
    e.preventDefault()
    const at = (options.findIndex((o) => o.id === value) + step + options.length) % options.length
    onPick(options[at].id)
    root.current?.querySelectorAll('button')[at]?.focus()
  }
  return (
    <div role="radiogroup" aria-label={label} className={wrap ? 'chips' : 'seg'} ref={root} onKeyDown={keys}>
      {options.map((o) => <button key={o.id} type="button" role="radio" aria-checked={o.id === value} tabIndex={o.id === value ? 0 : -1} onClick={() => onPick(o.id)}>{o.label}</button>)}
    </div>
  )
}

export const Switch = ({ label, on, onChange, disabled }: { label: string; on: boolean; onChange: (on: boolean) => void; disabled?: boolean }) => (
  <button type="button" role="switch" aria-checked={on} aria-label={label} className="switch" disabled={disabled} onClick={() => onChange(!on)}><span /></button>
)

/** One of many that can be picked. `mixed`: some of what it stands for. */
export const Check = ({ label, on, onChange, disabled }: { label: string; on: boolean | 'mixed'; onChange: (on: boolean) => void; disabled?: boolean }) => (
  <button type="button" role="checkbox" aria-checked={on} aria-label={label} className="check" disabled={disabled} onClick={() => onChange(on !== true)}><span>{on === true ? <Icon name="check" size={14} /> : on === 'mixed' ? <i /> : null}</span></button>
)

export const Field = ({ label, value, onChange, hint, ...rest }: { label: string; value: string; onChange: (v: string) => void; hint: string; 'aria-controls'?: string; 'aria-activedescendant'?: string }) => {
  const id = useId()
  return <><label className="eyebrow" htmlFor={id}>{label}</label><input id={id} className="big" value={value} maxLength={200} placeholder={hint} autoFocus autoComplete="off" {...rest} onChange={(e) => onChange(e.target.value)} /></>
}

/** One line of text. A secret is not shown and not remembered. */
export const Line = ({ label, value, onChange, hint, secret, autoFocus }: { label: string; value: string; onChange: (v: string) => void; hint?: string; secret?: boolean; autoFocus?: boolean }) => {
  const id = useId()
  return <div className="line"><label htmlFor={id}>{label}</label><input id={id} type={secret ? 'password' : 'text'} value={value} maxLength={2000} placeholder={hint} autoFocus={autoFocus} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={(e) => onChange(e.target.value)} /></div>
}

export const Chip = ({ children, tone = '' }: { children: ReactNode; tone?: string }) => <span className={`chip ${tone}`}>{children}</span>
export const Dot = ({ tone }: { tone: string }) => <span className={`dot ${tone}`} aria-hidden="true" />

export const Section = ({ title, side, children }: { title: string; side?: ReactNode; children: ReactNode }) => (
  <section><header><h2>{title}</h2>{side && <span className="side">{side}</span>}</header>{children}</section>
)

export const Row = ({ icon, tone = '', title, note, children }: { icon?: IconName; tone?: string; title: string; note: ReactNode; children?: ReactNode }) => (
  <div className="row">{icon && <span className={tone}><Icon name={icon} size={17} /></span>}<div className="words"><div className="t">{title}</div><div className="n">{note}</div></div>{children}</div>
)

/** A whole state: one icon, what is going on, and what to do about it. */
export const Notice = ({ icon, tone = '', title, text, children, error }: { icon: IconName; tone?: string; title: string; text?: string; children?: ReactNode; error?: string }) => (
  <div className="notice"><span className={tone}><Icon name={icon} size={28} /></span><h1>{title}</h1>{text && <p>{text}</p>}{children && <div className="acts">{children}</div>}<Trouble text={error} /></div>
)

export const Trouble = ({ text }: { text?: string }) => <div role="alert" className="trouble">{text}</div>

export const Kbd = ({ keys }: { keys: string }) => <kbd>{keys}</kbd>

/** Runs on Escape, unless a menu that is open took it. */
export function useEscape(run: () => void) {
  const now = useRef(run)
  now.current = run
  useEffect(() => {
    const key = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) now.current() }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])
}

export const Skeleton = () => <div className="skeleton" role="status" aria-label={w().reading}><i /><i /><i /><i /><i /></div>
