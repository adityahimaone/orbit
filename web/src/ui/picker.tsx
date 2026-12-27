import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@ui-sdk/react/command'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@ui-sdk/react/popover'
import { Select, SelectContent, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@ui-sdk/react/select'
import { useState, type ReactNode } from 'react'
import { t } from '../i18n'
import { Icon } from './icons'

type Props<T extends string> = {
  label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; hideLabel?: boolean
  /** A small mark in front of a choice, like the colour of a harness. It repeats what the words say. */
  mark?: (v: T) => ReactNode
  /** What was typed can be used as the value, for a list that may not be complete. */
  custom?: boolean
}

/** A list longer than this gets a search field. */
const LONG = 7

/** One choice from a list. A long or open list is one that can be searched. */
export function Picker<T extends string>(p: Props<T>) {
  return p.custom || p.options.length > LONG ? <Searchable {...p} /> : <Short {...p} />
}

function Short<T extends string>({ label, value, options, onChange, hideLabel, mark }: Props<T>) {
  return (
    <div className="field">
      <Select items={options.map(([v, text]) => ({ value: v as string, label: text }))} value={value as string} onValueChange={(v) => typeof v === 'string' && onChange(v as T)}>
        <SelectLabel className={hideLabel ? 'sr' : undefined}>{label}</SelectLabel>
        <SelectTrigger className="select">{mark?.(value)}<SelectValue /><Icon name="updown" size={15} /></SelectTrigger>
        <SelectContent>
          {options.map(([v, text]) => <SelectItem key={v} value={v as string}>{mark?.(v)}{text}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  )
}

const TYPED = 'typed:'

function Searchable<T extends string>({ label, value, options, onChange, hideLabel, mark, custom }: Props<T>) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const current = options.find(([v]) => v === value)?.[1] ?? value
  const q = query.trim()
  const low = q.toLowerCase()
  const shown = options.filter(([v, text]) => !low || `${text} ${v}`.toLowerCase().includes(low))
  const pick = (v: string) => { setOpen(false); setQuery(''); onChange((v.startsWith(TYPED) ? v.slice(TYPED.length) : v.slice(1)) as T) }
  return (
    <div className="field">
      <span className={hideLabel ? 'sr' : undefined} aria-hidden="true">{label}</span>
      <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQuery('') }}>
        <PopoverTrigger className="select" aria-label={t('common.chosen', { label, value: current })}>
          {mark?.(value)}<span className="picked">{current}</span><Icon name="updown" size={15} />
        </PopoverTrigger>
        <PopoverContent className="pickpop" align="start">
          <PopoverTitle className="sr">{label}</PopoverTitle>
          <Command loop filter={false} query={query} onQueryChange={setQuery} onAction={pick}>
            <div className="paletteinput">
              <Icon name="search" size={16} />
              <CommandInput autoFocus aria-label={t('common.searchIn', { label })} placeholder={t('common.searchHint')} />
            </div>
            <CommandEmpty className="m pickempty">{t('common.noMatch')}</CommandEmpty>
            <CommandList>
              {/* A value of "" is not a command, so every value carries a mark in front. */}
              {shown.map(([v, text]) => (
                <CommandItem key={v} value={`=${v}`}>
                  {mark?.(v)}<span>{text}</span>{v === value && <Icon name="check" size={15} />}
                </CommandItem>
              ))}
              {custom && q && !options.some(([v]) => v === q) && <CommandItem value={TYPED + q}><span>{t('common.useTyped', { value: q })}</span></CommandItem>}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  )
}
