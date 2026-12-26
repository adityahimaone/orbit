import { useSyncExternalStore, type CSSProperties } from 'react'
import { createToaster, Toast, ToastAction, ToastClose, ToastDescription, ToastProgress, ToastRegion, ToastTitle } from '@ui-sdk/react/toast'
import { t } from '../i18n'
import { Icon, type IconName } from './icons'

type Tone = 'success' | 'error' | 'warning' | 'info'
export type ToastExtra = { description?: string; action?: { label: string; onAction: () => unknown } }

const toaster = createToaster<string>()

// An error stays until it is closed, so it cannot vanish before it is read (docs/DESIGN.md).
const life: Record<Tone, number> = { success: 4000, info: 4000, warning: 6000, error: Infinity }
const icon: Record<Tone, IconName> = { success: 'okay', info: 'info', warning: 'alert', error: 'fail' }

// The message is the id: saying the same thing again restarts that toast and does not stack a copy.
const show = (type: Tone) => (title: string, extra?: ToastExtra) => {
  toaster({ id: `${type}:${title}`, type, title, duration: extra?.action ? Math.max(life[type], 8000) : life[type], ...extra })
}

export const toast = { success: show('success'), error: show('error'), warning: show('warning'), info: show('info') }

// Phones show toasts at the top, clear of the tab bar.
const narrow = () => matchMedia('(max-width:800px)')
const watch = (on: () => void) => {
  const m = narrow()
  m.addEventListener('change', on)
  return () => m.removeEventListener('change', on)
}

export function Toasts() {
  const top = useSyncExternalStore(watch, () => narrow().matches, () => false)
  return (
    <ToastRegion toaster={toaster} side={top ? 'top' : 'bottom'} align="end" maxVisible={3} aria-label={t('toast.label')}>
      {(item) => (
        <Toast style={{ zIndex: 100 - toaster.toasts().findIndex((x) => x.id === item.id) } as CSSProperties}>
          <span className="toasticon"><Icon name={icon[item.type as Tone]} size={16} /></span>
          <div className="toasttext">
            <ToastTitle />
            <ToastDescription />
          </div>
          <ToastAction className="btn small" />
          <ToastClose className="toastclose" aria-label={t('common.close')}><Icon name="x" size={14} /></ToastClose>
          <ToastProgress />
        </Toast>
      )}
    </ToastRegion>
  )
}
