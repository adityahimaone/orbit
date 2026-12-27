import { Command, CommandEmpty, CommandGroup, CommandGroupLabel, CommandInput, CommandItem, CommandList } from '@ui-sdk/react/command'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@ui-sdk/react/popover'
import { Select, SelectContent, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@ui-sdk/react/select'
import { useId, useState, type ReactNode } from 'react'
import { t } from '../i18n'
import { Wrong } from './form'
import { Icon } from './icons'

/** `note`: a second, quieter line, like the id behind a name. `group`: the heading it stands under in a long list. */
export type Choice<T extends string = string> = readonly [value: T, text: string, more?: { note?: string; group?: string }]

type Props<T extends string> = {
  label: string; value: T; options: readonly Choice<T>[]; onChange: (v: T) => void; hideLabel?: boolean
  /** A small mark in front of a choice, like the colour of a harness. It repeats what the words say. */
  mark?: (v: T) => ReactNode
  /** What was typed can be used as the value, for a list that may not be complete. */
  custom?: boolean
  /** Shows a small button with this text instead of a field: each choice is added to something. */
  action?: string
  error?: string
}

/** A list longer than this gets a search field. */
const LONG = 7

/** One choice from a list. A long or open list is one that can be searched. */
export function Picker<T extends string>(p: Props<T>) {
  return p.custom || p.action || p.options.length > LONG ? <Searchable {...p} /> : <Short {...p} />
}

function Short<T extends string>({ label, value, options, onChange, hideLabel, mark, error }: Props<T>) {
  const id = useId()
  return (
    <div className="field">
      <Select items={options.map(([v, text]) => ({ value: v as string, label: text }))} value={value as string} onValueChange={(v) => typeof v === 'string' && onChange(v as T)}>
        <SelectLabel className={hideLabel ? 'sr' : undefined}>{label}</SelectLabel>
        <SelectTrigger className="select" aria-invalid={!!error || undefined} aria-describedby={error ? id : undefined}>{mark?.(value)}<span className="picked"><SelectValue /></span><Icon name="updown" size={15} /></SelectTrigger>
        <SelectContent>
          {options.map(([v, text, more]) => <SelectItem key={v} value={v as string}>{mark?.(v)}<Words text={text} note={more?.note} />{v === value && <Icon name="check" size={15} />}</SelectItem>)}
        </SelectContent>
      </Select>
      <Wrong id={id} text={error} />
    </div>
  )
}

const Words = ({ text, note }: { text: string; note?: string }) => <span className="choice"><span>{text}</span>{note && <small>{note}</small>}</span>

const TYPED = 'typed:'

function Searchable<T extends string>({ label, value, options, onChange, hideLabel, mark, custom, action, error }: Props<T>) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const id = useId()
  const current = options.find(([v]) => v === value)
  const name = current?.[1] ?? value
  const q = query.trim()
  // Every word has to be there, in any order: "opus 5.6" also finds "claude-opus-5-6".
  const want = q.toLowerCase().split(/\s+/).filter(Boolean)
  const shown = options.filter(([v, text, more]) => { const all = `${text} ${v} ${more?.note ?? ''}`.toLowerCase(); return want.every((w) => all.includes(w) || all.includes(w.replaceAll('.', '-'))) })
  const groups = new Map<string, Choice<T>[]>()
  for (const o of shown) groups.set(o[2]?.group ?? '', [...(groups.get(o[2]?.group ?? '') ?? []), o])
  const pick = (v: string) => { setOpen(false); setQuery(''); onChange((v.startsWith(TYPED) ? v.slice(TYPED.length) : v.slice(1)) as T) }
  // A value of "" is not a command, so every value carries a mark in front.
  const item = ([v, text, more]: Choice<T>) => (
    <CommandItem key={v} value={`=${v}`}>
      {mark?.(v)}<Words text={text} note={more?.note} />{!action && v === value && <Icon name="check" size={15} />}
    </CommandItem>
  )
  return (
    <div className={action ? 'adder' : 'field'}>
      {!action && <span className={hideLabel ? 'sr' : undefined} aria-hidden="true">{label}</span>}
      <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQuery('') }}>
        {action
          ? <PopoverTrigger className="btn small"><Icon name="plus" size={14} />{action}</PopoverTrigger>
          : (
            <PopoverTrigger className="select" aria-label={t('common.chosen', { label, value: name })} aria-invalid={!!error || undefined} aria-describedby={error ? id : undefined}>
              {mark?.(value)}<span className="picked">{name}</span><Icon name="updown" size={15} />
            </PopoverTrigger>
          )}
        <PopoverContent className="pickpop" align="start">
          <PopoverTitle className="sr">{label}</PopoverTitle>
          <Command loop filter={false} query={query} onQueryChange={setQuery} onAction={pick} defaultValue={!action && current ? `=${value}` : undefined}>
            <div className="paletteinput">
              <Icon name="search" size={16} />
              <CommandInput autoFocus aria-label={t('common.searchIn', { label })} placeholder={t(custom ? 'common.searchOrType' : 'common.searchHint')} />
            </div>
            <CommandEmpty className="m pickempty">{t('common.noMatch')}</CommandEmpty>
            <CommandList>
              {[...groups].map(([group, list]) => (group
                ? <CommandGroup key={group}><CommandGroupLabel className="pickgroup">{group}</CommandGroupLabel>{list.map(item)}</CommandGroup>
                : list.map(item)))}
              {custom && q && !options.some(([v]) => v === q) && <CommandItem value={TYPED + q}><Words text={t('common.useTyped', { value: q })} /></CommandItem>}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      <Wrong id={id} text={error} />
    </div>
  )
}
