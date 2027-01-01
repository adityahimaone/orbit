import { useState } from 'react'
import { send } from '../actions'
import { age, type Mark, dateTime } from '../format'
import { t, tx } from '../i18n'
import type { CalendarAccount } from '../today'
import { Button } from '../ui/button'
import { Icon } from '../ui/icons'
import { Confirm, Dot, Modal } from '../ui/kit'
import { NavLink } from '../ui/link'
import { Picker } from '../ui/picker'
import { Tip } from '../ui/tooltip'
import type { Go } from './Hours'
import { reason } from '../api'

const URL = '/api/m/today'
const COLORS = [0, 1, 2, 3, 4, 5] as const

const statusMark = (a: CalendarAccount): Mark => (a.missing || a.state === 'error' ? 'danger' : a.state === 'stale' ? 'warn' : 'ok')

/** Filter bar for multi-account calendars plus optional Orbit Plan and Due layers. */
export function AccountFilterBar({
  accounts, hidden, onToggle, layers, onManage, compact,
}: {
  accounts: CalendarAccount[]
  hidden: Set<string>
  onToggle: (id: string) => void
  layers?: { plan: boolean; due: boolean; onPlan: () => void; onDue: () => void }
  onManage: () => void
  compact?: boolean
}) {
  if (!accounts.length && !layers) return null
  return (
    <div className={`calbar${compact ? ' compact' : ''}`} role="group" aria-label={t('today.cal.filters')}>
      <div className="calpills">
        {accounts.map((a) => {
          const on = !hidden.has(a.id)
          const issue = a.missing || a.state !== 'live'
          const why = a.error ? reason(a.error) : ''
          const pill = (
            <Button
              key={a.id}
              type="button"
              className="calpill"
              data-cal={a.color}
              aria-pressed={on}
              onClick={() => onToggle(a.id)}
            >
              <i className="calswatch" aria-hidden="true" />
              <span>{a.name}</span>
              {issue && <Dot s={statusMark(a)} />}
              {issue && <span className="m">{a.state === 'stale' && !a.error ? t('today.cal.behind') : t('today.cal.failing')}</span>}
            </Button>
          )
          return issue ? <Tip key={a.id} text={a.ok_at ? t('today.cal.lastRead', { time: dateTime(new Date(a.ok_at * 1000).toISOString()), why }) : t('today.cal.neverRead', { why })}>{pill}</Tip> : pill
        })}
        {layers && (
          <>
            <Button type="button" className="calpill layer" aria-pressed={layers.plan} onClick={layers.onPlan}>
              <i className="calswatch planned" aria-hidden="true" />
              <span>{t('today.cal.layerPlan')}</span>
            </Button>
            <Button type="button" className="calpill layer" aria-pressed={layers.due} onClick={layers.onDue}>
              <Icon name="board" size={12} />
              <span>{t('today.cal.layerDue')}</span>
            </Button>
          </>
        )}
      </div>
      <div className="calbar-actions">
        {accounts.length > 0 && (
          <Tip text={t('today.calendar.sync')}>
            <Button type="button" className="icon btn" aria-label={t('today.calendar.sync')} onClick={() => send(`${URL}/calendar/sync`, 'POST', undefined, t('today.calendar.synced'))}>
              <Icon name="sync" size={15} />
            </Button>
          </Tip>
        )}
        <Button type="button" className="btn small" onClick={onManage}>
          <Icon name={accounts.length ? 'set' : 'plus'} size={14} />
          <span>{accounts.length ? t('today.calendar.count', { count: accounts.length }) : t('today.calendar.connect')}</span>
        </Button>
      </div>
    </div>
  )
}

/** Modal to combine multiple Google Calendar accounts, choose account colours, sync, or disconnect one. */
export function CalendarsModal({
  accounts, free, now, go, onClose,
}: {
  accounts: CalendarAccount[]
  free: { id: string; name: string }[]
  now: number
  go: Go
  onClose: () => void
}) {
  const [picked, setPicked] = useState('')
  const [removing, setRemoving] = useState<CalendarAccount | null>(null)
  const nextId = picked && free.some((f) => f.id === picked) ? picked : free[0]?.id ?? ''

  const add = async () => {
    if (!nextId) return
    if (await send(`${URL}/calendar`, 'POST', { connection: nextId }, t('today.calendar.added'))) {
      setPicked('')
      void send(`${URL}/calendar/sync`, 'POST', undefined, t('today.calendar.synced'))
    }
  }

  return (
    <>
      <Modal title={t('today.calendar.manage')} onClose={onClose} className="calmodal">
        <p className="m">{t('today.calendar.combined')}</p>
        {accounts.length > 0 ? (
          <ul className="calaccounts">
            {accounts.map((a) => (
              <li key={a.id} className="calacctrow">
                <div className="calaccthead">
                  <div className="calacctinfo">
                    <span className="calacctname">
                      <i className="calswatch" data-cal={a.color} aria-hidden="true" />
                      <strong>{a.name}</strong>
                    </span>
                    <span className="m">
                      <Dot s={statusMark(a)} /> {t(`today.calendar.status.${a.state}`)} · {a.ok_at ? t('today.calendar.syncedAt', { age: age(a.ok_at, now * 1000) }) : t('today.calendar.neverSynced')}
                    </span>
                  </div>
                  <Button type="button" className="btn small danger" aria-label={`${t('today.calendar.off')}: ${a.name}`} onClick={() => setRemoving(a)}>
                    {t('today.calendar.off')}
                  </Button>
                </div>
                {a.missing && (
                  <div className="calacctwarn">
                    <p className="m">{t('today.calendar.approve')}</p>
                    <NavLink to="/tools/tools" go={(to) => { onClose(); go(to) }} className="btn small">{t('today.calendar.tools')}</NavLink>
                  </div>
                )}
                <div className="calswatches" role="group" aria-label={`${t('today.calendar.color')}: ${a.name}`}>
                  {COLORS.map((c) => (
                    <Button
                      key={c}
                      type="button"
                      className="calswatchbtn"
                      data-cal={c}
                      aria-pressed={a.color === c}
                      aria-label={tx(`today.calendar.colors.c${c}`, String(c + 1))}
                      onClick={() => send(`${URL}/calendar/${a.id}`, 'PATCH', { color: c }, t('today.calendar.colorSaved'))}
                    >
                      <i aria-hidden="true" />
                    </Button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="m calempty">{t('today.calendar.none')}</p>
        )}

        <div className="caladd">
          {free.length > 0 ? (
            <div className="row">
              <div className="grow">
                <Picker label={t('today.calendar.pick')} hideLabel value={nextId} onChange={setPicked} options={free.map((f) => [f.id, f.name] as const)} />
              </div>
              <Button type="button" className="primary" onClick={add}>
                <Icon name="plus" size={15} />
                <span>{accounts.length ? t('today.calendar.connectMore') : t('today.calendar.connect')}</span>
              </Button>
            </div>
          ) : (
            <div className="row">
              <NavLink to="/tools" go={(to) => { onClose(); go(to) }} className="btn small">
                <Icon name="plus" size={14} />
                <span>{t('today.calendar.add')}</span>
              </NavLink>
            </div>
          )}
        </div>

        <div className="row end">
          {accounts.length > 0 && (
            <Button type="button" className="btn" onClick={() => send(`${URL}/calendar/sync`, 'POST', undefined, t('today.calendar.synced'))}>
              <Icon name="sync" size={15} />
              <span>{t('today.calendar.sync')}</span>
            </Button>
          )}
          <Button type="button" className="btn" onClick={onClose}>{t('today.cal.close')}</Button>
        </div>
      </Modal>
      {removing && (
        <Confirm
          title={t('today.calendar.offTitle', { name: removing.name })}
          text={t('today.calendar.offText', { name: removing.name })}
          action={t('today.calendar.off')}
          onYes={() => void send(`${URL}/calendar/${removing.id}`, 'DELETE', undefined, t('today.calendar.offDone'))}
          onClose={() => setRemoving(null)}
        />
      )}
    </>
  )
}
