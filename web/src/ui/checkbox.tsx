import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'

/** `some`: part of the group is checked. The label is for screen readers. */
export function Check({ label, checked, some, disabled, onChange }: { label: string; checked: boolean; some?: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <Checkbox className="check" aria-label={label} checked={some && !checked ? 'indeterminate' : checked} disabled={disabled} onCheckedChange={(v) => onChange(v === true)}>
      <CheckboxIndicator>{some && !checked ? '–' : '✓'}</CheckboxIndicator>
    </Checkbox>
  )
}
