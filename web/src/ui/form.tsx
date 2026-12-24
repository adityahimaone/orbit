import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { PasswordInput, PasswordInputControl, PasswordInputToggle } from '@ui-sdk/react/password-input'
import { Textarea } from '@ui-sdk/react/textarea'
import type { ComponentProps } from 'react'
import { t } from '../i18n'
import { Icon } from './icons'

type Props = { label: string; value: string; onChange: (v: string) => void } & Omit<ComponentProps<typeof Input>, 'value' | 'onChange' | 'onValueChange' | 'defaultValue'>

export function TextField({ label, value, onChange, ...rest }: Props) {
  return (
    <Field className="field">
      <FieldLabel>{label}</FieldLabel>
      <Input {...rest} value={value} onValueChange={(v) => onChange(v)} />
    </Field>
  )
}

export function TextArea({ label, placeholder, value, onChange, autoFocus, rows = 5 }: { label: string; placeholder: string; value: string; onChange: (v: string) => void; autoFocus?: boolean; rows?: number }) {
  return (
    <Field className="field">
      <FieldLabel>{label}</FieldLabel>
      <Textarea className="area" placeholder={placeholder} value={value} onValueChange={(v: string) => onChange(v)} autoFocus={autoFocus} spellCheck={false} autoComplete="off" rows={rows} />
    </Field>
  )
}

export function SearchBox({ label, placeholder, value, onChange }: { label: string; placeholder: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="filter">
      <Icon name="search" size={16} />
      <Input aria-label={label} placeholder={placeholder} value={value} onValueChange={(v) => onChange(v)} autoComplete="off" />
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
