import { AlertDialog, AlertDialogBackdrop, AlertDialogClose, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from '@ui-sdk/react/alert-dialog'
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle } from '@ui-sdk/react/dialog'
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from '@ui-sdk/react/segmented-control'
import type { CSSProperties, ReactNode } from 'react'
import { send } from '../actions'
import { age, sourceError, type Mark, type SourceState } from '../format'
import { t } from '../i18n'
import { reload, type Live } from '../live'
import { Button } from './button'
import { Icon } from './icons'

/** Shape and text carry the status, not colour alone. */
export const Dot = ({ s }: { s: Mark }) => <i className={`dot ${s}`} aria-hidden="true" />
export const Status = ({ s, label }: { s: Mark; label?: string }) => <span className="status"><Dot s={s} />{label ?? t(`status.${s}`)}</span>

/** `quiet`: the page heading already says the title, so only screen readers get it here. */
export function Card({ title, note, actions, children, className = '', quiet }: { title?: string; note?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; quiet?: boolean }) {
  return (
    <section className={`card ${className}`} aria-label={title}>
      {title && (!quiet || note || actions) && <header className="cardhead"><div><h2 className={quiet ? 'sr' : undefined}>{title}</h2>{note && <p className="m">{note}</p>}</div>{actions}</header>}
      {children && <div className="well">{children}</div>}
    </section>
  )
}

export function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) {
  return (
    <SegmentedControl className="seg" aria-label={label} value={value as string} onValueChange={(v) => typeof v === 'string' && onChange(v as T)}>
      <SegmentedControlIndicator />
      {options.map(([v, text]) => <SegmentedControlItem key={v} value={v as string}>{text}</SegmentedControlItem>)}
    </SegmentedControl>
  )
}

/** Digits come up one after another when the value changes. Screen readers get the plain text. */
export const Roll = ({ text }: { text: string }) => (
  <><span className="sr">{text}</span><span className="roll" key={text} aria-hidden="true">{[...text].map((c, k) => <i key={k} style={{ '--k': k } as CSSProperties}>{c}</i>)}</span></>
)

export const Empty = ({ children }: { children: ReactNode }) => <p className="empty m">{children}</p>
export const Skeleton = ({ rows = 3 }: { rows?: number }) => <div className="skeleton" role="status" aria-label={t('app.loading')}>{Array.from({ length: rows }, (_, i) => <i key={i} />)}</div>

/** One heading per page: title, what it is, and its main actions on the right. */
/** Shows its controls without letting them be used. */
export function Locked({ off, children }: { off: boolean; children: ReactNode }) {
  return <fieldset className="plain" disabled={off}>{children}</fieldset>
}

export function PageHeader({ title, lead, children }: { title: ReactNode; lead?: ReactNode; children?: ReactNode }) {
  return (
    <header className="headline">
      <div>
        <h1>{title}</h1>
        {lead && <p className="m">{lead}</p>}
      </div>
      {children && <div className="row">{children}</div>}
    </header>
  )
}

export function ErrorState({ message, stale, retry = reload }: { message: string; stale?: boolean; retry?: () => unknown }) {
  return (
    <div role="alert" className={stale ? 'banner' : 'errorstate'}>
      <p>{stale ? `${t('source.refreshFailed')} ${message}` : message}</p>
      <Button type="button" className="btn small" onClick={() => { retry() }}>{t('app.retry')}</Button>
    </div>
  )
}

/** Loading, error, module-off and stale states in one place. */
export function Load<T>({ q, rows, children }: { q: Live<T>; rows?: number; children: (data: T) => ReactNode }) {
  if (q.data === null) return q.error ? <ErrorState message={q.error} /> : <Skeleton rows={rows} />
  return (
    <>
      {q.error && <ErrorState message={q.error} stale />}
      {children(q.data)}
    </>
  )
}

export function Sources({ sources, now }: { sources: SourceState[]; now: number }) {
  if (!sources.length) return <p className="m">{t('source.unset')}</p>
  return (
    <ul className="sources">
      {sources.map((s) => (
        <li key={s.source}>
          <Dot s={s.state === 'live' ? 'ok' : 'unknown'} />
          {s.source}: {age(s.ok_at, now)}{s.state === 'stale' && ` (${t('source.stale')})`}{s.error && `, ${t('source.failed', { age: age(s.tried_at, now), error: sourceError(s.error) })}`}
          {s.error && <Button type="button" className="btn small" aria-label={t('source.retryOne', { source: s.source })} onClick={() => send(`/api/sources/${encodeURIComponent(s.source)}/refresh`, 'POST')}>{t('app.retry')}</Button>}
        </li>
      ))}
    </ul>
  )
}

/** Mounted means open; closing calls onClose. `note` stands next to the title and adds a close button, for a tall dialog. */
export function Modal({ title, onClose, children, className = '', hideTitle, note }: { title: string; onClose: () => void; children: ReactNode; className?: string; hideTitle?: boolean; note?: ReactNode }) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogBackdrop />
      <DialogContent className={`modal ${className}`}>
        {note === undefined ? <DialogTitle className={hideTitle ? 'sr' : undefined}>{title}</DialogTitle> : (
          <header className="modalhead">
            <DialogTitle>{title}</DialogTitle><span className="m">{note}</span>
            <DialogClose className="icon" aria-label={t('common.close')}><Icon name="x" size={16} /></DialogClose>
          </header>
        )}
        {children}
      </DialogContent>
    </Dialog>
  )
}

/** `safe`: nothing is lost by saying yes, so the button is not red. */
export function Confirm({ title, text, action, onYes, onClose, safe }: { title: string; text: string; action: string; onYes: () => void; onClose: () => void; safe?: boolean }) {
  return (
    <AlertDialog
      open
      onOpenChange={(open, details) => {
        if (open) return
        if (details.returnValue === 'confirm') onYes()
        onClose()
      }}
    >
      <AlertDialogBackdrop />
      <AlertDialogContent className="modal">
        <AlertDialogTitle>{title}</AlertDialogTitle>
        <AlertDialogDescription className="m">{text}</AlertDialogDescription>
        <div className="row end">
          <AlertDialogClose className="btn">{t('common.cancel')}</AlertDialogClose>
          <AlertDialogClose className={safe ? 'primary' : 'danger'} value="confirm">{action}</AlertDialogClose>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** Line and area over real points. Fewer than two points draws nothing. */
export function Spark({ points, max, limit, label, className = 'spark' }: { points?: [number, number][]; max?: number; limit?: number; label?: string; className?: string }) {
  if (!points || points.length < 2) return null
  const t0 = points[0][0], span = points[points.length - 1][0] - t0 || 1
  const values = points.map((p) => p[1])
  const lo = max ? Math.max(0, Math.min(...values) - 10) : Math.min(...values) - 1
  const hi = max ?? Math.max(...values) + 1
  const y = (v: number) => (100 - ((v - lo) / (hi - lo || 1)) * 90 - 5).toFixed(1)
  const line = points.map(([t, v], i) => `${i ? 'L' : 'M'}${(((t - t0) / span) * 100).toFixed(1)} ${y(v)}`).join('')
  return (
    <svg className={className} viewBox="0 0 100 100" preserveAspectRatio="none" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <path d={`${line}L100 100L0 100Z`} className="area" />
      <path d={line} className="line" />
      {limit !== undefined && limit > lo && limit < hi && <path d={`M0 ${y(limit)}H100`} className="limit" />}
    </svg>
  )
}
