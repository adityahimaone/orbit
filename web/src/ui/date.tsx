import { CalendarDay, CalendarGrid, CalendarHeading, CalendarNext, CalendarPrevious, CalendarWeekday, CalendarWeekdays, CalendarWeeks, DatePicker, DatePickerClear, DatePickerContent, DatePickerHint, DatePickerInput, DatePickerPreset, DatePickerTrigger } from '@ui-sdk/react/date-picker'
import { useId, useState } from 'react'
import { locale, t } from '../i18n'
import { Wrong } from './form'
import { Icon } from './icons'

/** "YYYY-MM-DD" of a day from now, on the clock of this browser. */
const inDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv') }

/**
 * One field for a date: click anywhere in it for the calendar, or type. Values are "YYYY-MM-DD"
 * or "". Typing follows the language's date order. `quick`: offers the days most often picked.
 */
export function DateField({ label, value, onChange, required, hint, quick, error }: { label: string; value: string; onChange: (v: string) => void; required?: boolean; hint?: boolean; quick?: boolean; error?: string }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <div className="field">
      <span aria-hidden="true">{label}</span>
      <DatePicker value={value || null} onValueChange={(v) => onChange(typeof v === 'string' ? v : '')} open={open} onOpenChange={setOpen} locale={locale()} required={required}>
        <div className="datefield" data-invalid={error ? '' : undefined}>
          <DatePickerTrigger className="icon" aria-label={t('renewal.pickDate')}><Icon name="ren" size={16} /></DatePickerTrigger>
          <DatePickerInput aria-label={label} aria-invalid={!!error || undefined} placeholder={t('renewal.datePlaceholder')} onClick={() => setOpen(true)} />
          {!!value && !required && <DatePickerClear className="icon" aria-label={t('renewal.clearDate')}><Icon name="x" size={14} /></DatePickerClear>}
        </div>
        <Wrong id={id} text={error} />
        {hint && <DatePickerHint className="m">{(s) => t('renewal.dueHint', { example: s.example })}</DatePickerHint>}
        <DatePickerContent className="calendar" align="start">
          {quick && (
            <div className="calquick">
              {([['today', 0], ['tomorrow', 1], ['week', 7]] as const).map(([k, n]) => <DatePickerPreset key={k} className="btn small" value={inDays(n)}>{t(`renewal.quick.${k}`)}</DatePickerPreset>)}
            </div>
          )}
          <div className="calhead">
            <CalendarPrevious className="icon" aria-label={t('renewal.prevMonth')}><Icon name="left" size={16} /></CalendarPrevious>
            <CalendarHeading />
            <CalendarNext className="icon" aria-label={t('renewal.nextMonth')}><Icon name="right" size={16} /></CalendarNext>
          </div>
          <CalendarGrid>
            <CalendarWeekdays>{(i) => <CalendarWeekday index={i} />}</CalendarWeekdays>
            <CalendarWeeks>{(cell) => <CalendarDay value={cell.date} />}</CalendarWeeks>
          </CalendarGrid>
          {!hint && <DatePickerHint className="m">{(s) => t('renewal.typeHint', { example: s.example })}</DatePickerHint>}
        </DatePickerContent>
      </DatePicker>
    </div>
  )
}
