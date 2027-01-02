import { Switch, SwitchThumb } from '@ui-sdk/react/switch'

/** On or off at once, with no button to confirm it. The label is for screen readers. */
export function Toggle({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return <Switch className="toggle" aria-label={label} checked={checked} disabled={disabled} onCheckedChange={onChange}><SwitchThumb /></Switch>
}
