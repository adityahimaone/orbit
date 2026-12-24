import { createToaster, Toast, ToastClose, ToastRegion, ToastTitle } from '@ui-sdk/react/toast'
import { t } from '../i18n'

const toaster = createToaster()

export const toast = (message: string) => { toaster(message) }

export function Toasts() {
  return (
    <ToastRegion toaster={toaster} maxVisible={2} pauseOnHover={false}>
      {() => (
        <Toast>
          <ToastTitle />
          <ToastClose className="btn small" aria-label={t('common.close')}>×</ToastClose>
        </Toast>
      )}
    </ToastRegion>
  )
}
