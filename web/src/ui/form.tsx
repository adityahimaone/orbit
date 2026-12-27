import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { PasswordInput, PasswordInputControl, PasswordInputToggle } from '@ui-sdk/react/password-input'
import { Textarea } from '@ui-sdk/react/textarea'
import { useId, useState, type ComponentProps } from 'react'
import { Button } from './button'
import { t } from '../i18n'
import { Icon } from './icons'

/** What is wrong with a field, right under it. */
export const Wrong = ({ id, text }: { id: string; text?: string }) => (text ? <p id={id} className="wrong" role="alert"><Icon name="alert" size={14} />{text}</p> : null)

type Props = { label: string; value: string; onChange: (v: string) => void; error?: string; hint?: string } & Omit<ComponentProps<typeof Input>, 'value' | 'onChange' | 'onValueChange' | 'defaultValue'>

export function TextField({ label, value, onChange, error, hint, ...rest }: Props) {
  const id = useId()
  return (
    <Field className="field">
      <FieldLabel>{label}</FieldLabel>
      <Input {...rest} value={value} onValueChange={(v) => onChange(v)} {...(error || hint ? { 'aria-describedby': id, 'aria-invalid': !!error } : {})} />
      {error ? <Wrong id={id} text={error} /> : hint && <p id={id} className="m">{hint}</p>}
    </Field>
  )
}

export function TextArea({ label, placeholder, value, onChange, autoFocus, rows = 5, error }: { label: string; placeholder: string; value: string; onChange: (v: string) => void; autoFocus?: boolean; rows?: number; error?: string }) {
  const id = useId()
  return (
    <Field className="field">
      <FieldLabel>{label}</FieldLabel>
      <Textarea className="area" placeholder={placeholder} value={value} onValueChange={(v: string) => onChange(v)} autoFocus={autoFocus} spellCheck={false} autoComplete="off" rows={rows} {...(error ? { 'aria-describedby': id, 'aria-invalid': true } : {})} />
      <Wrong id={id} text={error} />
    </Field>
  )
}

/** `keys`: the key that jumps here, shown while the field is empty. */
export function SearchBox({ label, placeholder, value, onChange, keys }: { label: string; placeholder: string; value: string; onChange: (v: string) => void; keys?: string }) {
  return (
    <div className="filter">
      <Icon name="search" size={16} />
      <Input aria-label={label} placeholder={placeholder} value={value} onValueChange={(v) => onChange(v)} autoComplete="off" data-search={keys ? '' : undefined} />
      {keys && !value && <kbd aria-hidden="true">{keys}</kbd>}
    </div>
  )
}

export function SecretField({ label, value, onChange, fresh, autoFocus }: { label: string; value: string; onChange: (v: string) => void; fresh?: boolean; autoFocus?: boolean }) {
  return (
    <Field className="field">
      <FieldLabel>{label}</FieldLabel>
      <PasswordInput className="secret" value={value} onValueChange={(v) => onChange(v)} autoComplete={fresh ? 'new-password' : 'off'}>
        <PasswordInputControl autoFocus={autoFocus} />
        <PasswordInputToggle className="btn small">{(s) => (s.visible ? t('common.hide') : t('common.show'))}</PasswordInputToggle>
      </PasswordInput>
    </Field>
  )
}

/** Words kept as chips. Enter or a comma adds one, Backspace in the empty field takes the last away. */
export function TagField({ label, placeholder, value, onChange, max, longest, suggestions = [], error }: { label: string; placeholder: string; value: string[]; onChange: (v: string[]) => void; max: number; longest: number; suggestions?: string[]; error?: string }) {
  const [text, setText] = useState('')
  const id = useId()
  const add = (words: string) => {
    const next = [...new Set([...value, ...words.split(',').map((w) => w.trim().slice(0, longest)).filter(Boolean)])]
    if (next.length > value.length) onChange(next)
    setText('')
  }
  const rest = suggestions.filter((s) => !value.includes(s) && (!text.trim() || s.toLowerCase().includes(text.trim().toLowerCase()))).slice(0, 6)
  return (
    <Field className="field">
      <FieldLabel>{label}</FieldLabel>
      <div className="tags" data-invalid={error ? '' : undefined}>
        {value.map((v) => <span key={v} className="chip">{v}<Button type="button" className="icon" aria-label={t('common.removeOne', { name: v })} onClick={() => onChange(value.filter((x) => x !== v))}><Icon name="x" size={12} /></Button></span>)}
        <Input
          value={text} placeholder={value.length ? '' : placeholder} autoComplete="off" aria-describedby={error ? id : undefined} aria-invalid={!!error || undefined}
          onValueChange={(v) => (v.includes(',') ? add(v) : setText(v))} onBlur={() => add(text)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && text.trim()) { e.preventDefault(); add(text) }
            else if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1))
          }}
        />
      </div>
      {!!rest.length && value.length < max && <div className="tagsuggest">{rest.map((s) => <Button key={s} type="button" className="btn small" onMouseDown={(e) => e.preventDefault()} onClick={() => add(s)}>{s}</Button>)}</div>}
      <Wrong id={id} text={error} />
    </Field>
  )
}
