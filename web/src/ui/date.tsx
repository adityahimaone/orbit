import { CalendarDay, CalendarGrid, CalendarHeading, CalendarNext, CalendarPrevious, CalendarWeekday, CalendarWeekdays, CalendarWeeks, DatePicker, DatePickerContent, DatePickerHint, DatePickerInput, DatePickerTrigger } from '@ui-sdk/react/date-picker'
import { locale, t } from '../i18n'
import { Icon } from './icons'

/** Values are "YYYY-MM-DD" or "". Typing follows the language's date order. */
export function DateField({ label, value, onChange, required, hint }: { label: string; value: string; onChange: (v: string) => void; required?: boolean; hint?: boolean }) {
  return (
    <div className="field">
      <span aria-hidden="true">{label}</span>
      <DatePicker value={value || null} onValueChange={(v) => onChange(typeof v === 'string' ? v : '')} locale={locale()} required={required}>
        <div className="daterow">
          <DatePickerInput aria-label={label} />
          <DatePickerTrigger className="icon btn" aria-label={t('renewal.pickDate')}><Icon name="ren" size={16} /></DatePickerTrigger>
        </div>
        {hint && <DatePickerHint className="m">{(s) => t('renewal.dueHint', { example: s.example })}</DatePickerHint>}
        <DatePickerContent className="calendar">
          <div className="calhead">
            <CalendarPrevious className="icon" aria-label={t('renewal.prevMonth')}><Icon name="left" size={16} /></CalendarPrevious>
            <CalendarHeading />
            <CalendarNext className="icon" aria-label={t('renewal.nextMonth')}><Icon name="right" size={16} /></CalendarNext>
          </div>
          <CalendarGrid>
            <CalendarWeekdays>{(i) => <CalendarWeekday index={i} />}</CalendarWeekdays>
            <CalendarWeeks>{(cell) => <CalendarDay value={cell.date} />}</CalendarWeeks>
          </CalendarGrid>
        </DatePickerContent>
      </DatePicker>
    </div>
  )
}
