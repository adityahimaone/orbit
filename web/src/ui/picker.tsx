import { Select, SelectContent, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@ui-sdk/react/select'
import { Icon } from './icons'

export function Picker<T extends string>({ label, value, options, onChange, hideLabel }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; hideLabel?: boolean }) {
  return (
    <div className="field">
      <Select items={options.map(([v, text]) => ({ value: v as string, label: text }))} value={value as string} onValueChange={(v) => typeof v === 'string' && onChange(v as T)}>
        <SelectLabel className={hideLabel ? 'sr' : undefined}>{label}</SelectLabel>
        <SelectTrigger className="select"><SelectValue /><Icon name="updown" size={15} /></SelectTrigger>
        <SelectContent>
          {options.map(([v, text]) => <SelectItem key={v} value={v as string}>{text}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  )
}
