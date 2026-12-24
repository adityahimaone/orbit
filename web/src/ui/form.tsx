import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { PasswordInput, PasswordInputControl, PasswordInputToggle } from '@ui-sdk/react/password-input'
import type { ComponentProps } from 'react'

type Props = { label: string; value: string; onChange: (v: string) => void } & Omit<ComponentProps<typeof Input>, 'value' | 'onChange' | 'onValueChange' | 'defaultValue'>

export function TextField({ label, value, onChange, ...rest }: Props) {
  return (
    <Field className="field">
      <FieldLabel>{label}</FieldLabel>
      <Input {...rest} value={value} onValueChange={(v) => onChange(v)} />
    </Field>
  )
}

export function SecretField({ label, value, onChange, fresh, autoFocus }: { label: string; value: string; onChange: (v: string) => void; fresh?: boolean; autoFocus?: boolean }) {
  return (
    <Field className="field">
      <FieldLabel>{label}</FieldLabel>
      <PasswordInput className="secret" value={value} onValueChange={(v) => onChange(v)} autoComplete={fresh ? 'new-password' : 'off'}>
        <PasswordInputControl autoFocus={autoFocus} />
        <PasswordInputToggle className="btn small" aria-label="Tampilkan PIN">{(s) => (s.visible ? 'Sembunyikan' : 'Lihat')}</PasswordInputToggle>
      </PasswordInput>
    </Field>
  )
}
