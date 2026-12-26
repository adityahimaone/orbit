import { type CSSProperties } from 'react'
import { dayOf, lanes, midnight, ZONE } from '../days'
import { duration } from '../format'
import { locale, t } from '../i18n'
import type { Meeting } from '../today'
import { Button } from '../ui/button'
import { Icon } from '../ui/icons'
import { Modal } from '../ui/kit'
import { ExtLink, NavLink } from '../ui/link'
import { Tip } from '../ui/tooltip'

/** What the plan puts into the free hours of today. */
export type Planned = { from: number; to: number; title: string; href: string }
type Box = { from: number; to: number; meeting?: Meeting; planned?: Planned }
export type Go = (to: string) => void

export const clock = (at: number) => new Date(at * 1000).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', timeZone: ZONE })
export const say = (day: string, o: Intl.DateTimeFormatOptions) => new Date(`${day}T00:00:00Z`).toLocaleDateString(locale(), { ...o, timeZone: 'UTC' })
export const nameOf = (m: Meeting) => m.title || t('today.plan.meeting')
const times = (m: Meeting) => (m.allDay ? t('today.plan.allDay') : `${clock(m.from)}–${clock(m.to)}`)

/** Busy timed meetings that overlap `m`. */
export function conflictsOf(meetings: Meeting[], m: Meeting): Meeting[] {
  if (m.allDay || m.free) return []
  return meetings.filter((o) => o !== m && !o.allDay && !o.free && o.from < m.to && o.to > m.from)
}

/** A box shorter than this many minutes could not hold a line of text. */
const LEAST = 15

/** The hours of one or more days, with meetings filled in by account colour and the plan dashed. */
export function Hours({
  days, meetings, planned = [], hours, now, go, onOpen, showAccount,
}: {
  days: string[]; meetings: Meeting[]; planned?: Planned[]; hours: [number, number]; now: number; go: Go; onOpen: (m: Meeting) => void; showAccount?: boolean
}) {
  const boxes = (day: string): Box[] => {
    const a = midnight(day), b = a + 86400
    // One that runs past midnight shows on both days, each with its own part.
    const cut = <T extends { from: number; to: number }>(x: T) => ({ from: Math.max(a, x.from), to: Math.min(b, x.to) })
    return [
      ...meetings.filter((m) => !m.allDay && m.to > a && m.from < b).map((m) => ({ ...cut(m), meeting: m })),
      ...planned.filter((p) => p.to > a && p.from < b).map((p) => ({ ...cut(p), planned: p })),
    ]
  }
  const all = days.map((day) => ({ day, list: boxes(day) }))
  const hour = (at: number, day: string) => (at - midnight(day)) / 3600
  const first = Math.max(0, Math.floor(Math.min(hours[0], ...all.flatMap((d) => d.list.map((x) => hour(x.from, d.day))))))
  const last = Math.min(24, Math.ceil(Math.max(hours[1], ...all.flatMap((d) => d.list.map((x) => hour(x.to, d.day))))))
  const top = (at: number, day: string) => `calc(${hour(at, day) - first} * var(--hour))`
  const today = dayOf(now)
  const showNowInGutter = days.includes(today) && hour(now, today) >= first && hour(now, today) <= last
  return (
    <div className="hours" style={{ '--n': last - first, '--cols': days.length } as CSSProperties}>
      <div className="gutter" aria-hidden="true">
        {Array.from({ length: last - first }, (_, i) => <span key={i}>{String(first + i).padStart(2, '0')}</span>)}
        {showNowInGutter && <b className="nowpill" style={{ top: top(now, today) }}>{clock(now)}</b>}
      </div>
      {all.map(({ day, list }) => (
        <ol key={day} aria-label={say(day, { weekday: 'long', day: 'numeric', month: 'long' })}>
          {lanes(list, LEAST * 60).map(({ item: x, lane, of }, i) => {
            const style = { top: top(x.from, day), height: `calc(${Math.max(LEAST / 60, (x.to - x.from) / 3600)} * var(--hour) - 2px)`, left: `${(lane / of) * 100}%`, width: `calc(${100 / of}% - 2px)` }
            const size = x.to - x.from < 45 * 60 ? 'short' : undefined
            const conflict = x.meeting ? conflictsOf(meetings, x.meeting).length > 0 : false
            const sub = x.meeting && showAccount && x.meeting.accountName && !size
              ? `${clock(x.from)}–${clock(x.to)} · ${x.meeting.accountName}`
              : `${clock(x.from)}–${clock(x.to)}`
            const text = (
              <>
                <strong>
                  {conflict && <i className="conflict-dot" aria-hidden="true" />}
                  {x.meeting ? nameOf(x.meeting) : x.planned!.title}
                </strong>
                <span>{sub}</span>
              </>
            )
            return (
              <li
                key={i}
                style={style}
                data-size={size}
                data-conflict={conflict || undefined}
                aria-current={x.from <= now && now < x.to ? 'time' : undefined}
              >
                {x.meeting ? (
                  conflict ? (
                    <Tip text={t('today.cal.conflict')}>
                      <Button type="button" className={`slot${x.meeting.free ? ' free' : ''}`} data-cal={x.meeting.color ?? 0} onClick={() => onOpen(x.meeting!)}>{text}</Button>
                    </Tip>
                  ) : (
                    <Button type="button" className={`slot${x.meeting.free ? ' free' : ''}`} data-cal={x.meeting.color ?? 0} onClick={() => onOpen(x.meeting!)}>{text}</Button>
                  )
                ) : x.planned!.href.startsWith('http') ? (
                  <ExtLink className="slot planned" href={x.planned!.href}>{text}</ExtLink>
                ) : (
                  <NavLink className="slot planned" to={x.planned!.href} go={go}>{text}</NavLink>
                )}
              </li>
            )
          })}
          {today === day && hour(now, day) >= first && hour(now, day) <= last && <li className="nowline" aria-hidden="true" style={{ top: top(now, day) }} />}
        </ol>
      ))}
    </div>
  )
}

export function MeetingDetail({ m, all = [], onClose }: { m: Meeting; all?: Meeting[]; onClose: () => void }) {
  const conflicts = conflictsOf(all, m)
  const span = m.allDay ? undefined : duration(Math.max(60, m.to - m.from))
  return (
    <Modal title={nameOf(m)} onClose={onClose} className="meetingmodal">
      <div className="meetingmeta">
        {m.accountName && (
          <span className="calacctbadge" data-cal={m.color ?? 0}>
            <i className="calswatch" aria-hidden="true" />
            {m.accountName}
          </span>
        )}
        {span && <span className="tag">{span}</span>}
      </div>
      <p className="meetingtime">{say(dayOf(m.from), { weekday: 'long', day: 'numeric', month: 'long' })} · {times(m)}</p>
      {m.where && <p className="m">{m.where}</p>}
      {m.free && <p className="m">{t('today.cal.free')}</p>}
      {conflicts.length > 0 && (
        <p className="meetingconflict" role="status">
          <Icon name="pulse" size={14} />
          <span>{t('today.cal.conflictDetail', { names: conflicts.map(nameOf).join(', ') })}</span>
        </p>
      )}
      <div className="row end">
        {m.link && <ExtLink className="btn" href={m.link}>{t('today.cal.google')}</ExtLink>}
        {m.join && <ExtLink className="primary todayopen" href={m.join}>{t('today.cal.join')}</ExtLink>}
        {!m.link && !m.join && <Button type="button" className="btn" onClick={onClose}>{t('today.cal.close')}</Button>}
      </div>
    </Modal>
  )
}
