import { createToaster, Toast, ToastClose, ToastRegion, ToastTitle } from '@ui-sdk/react/toast'

const toaster = createToaster()

export const toast = (message: string) => { toaster(message) }

export function Toasts() {
  return (
    <ToastRegion toaster={toaster} maxVisible={2} pauseOnHover={false}>
      {() => (
        <Toast>
          <ToastTitle />
          <ToastClose className="btn small" aria-label="Tutup">×</ToastClose>
        </Toast>
      )}
    </ToastRegion>
  )
}
