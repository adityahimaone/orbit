import { number } from '../format'
import { t, tx } from '../i18n'
import type { Setting } from '../types'

export const label = (key: string) => tx(`settings.items.${key}.label`, key)
export const note = (key: string) => tx(`settings.items.${key}.note`, '')

/** 900 becomes "15 min", 3600 "1 h". Words such as "Off" come from the language file. */
export function show(value: Setting['value'], unit?: Setting['unit']) {
  if (typeof value !== 'number' || !unit || (unit === 'duration' && value === 0)) return tx(`settings.value.${value}`, String(value))
  if (unit === 'count') return number(value)
  if (unit === 'hour') return `${String(value).padStart(2, '0')}:00`
  if (unit !== 'duration') return t(`settings.value.${unit}`, { count: value, n: number(value) })
  return value < 3600 ? t('settings.value.minutes', { n: value / 60 }) : value <= 86400 ? t('settings.value.hours', { n: value / 3600 }) : t('settings.value.days', { count: value / 86400, n: number(value / 86400) })
}

/** A step away from the safe end of the options. The server decides the same way and asks for the passkey. */
export function loosens({ options, safer, value }: Setting, to: Setting['value']) {
  const at = (v: Setting['value']) => options.findIndex((o) => o === v)
  const step = at(to) - at(value)
  return safer === 'first' ? step > 0 : safer === 'last' && step < 0
}

/** The clock `seconds` after a full hour. */
export function clock(hour: number, seconds: number) {
  const minutes = hour * 60 + seconds / 60
  const pad = (n: number) => String(n).padStart(2, '0')
  const time = `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`
  return minutes >= 1440 ? t('settings.nextDay', { time }) : time
}
