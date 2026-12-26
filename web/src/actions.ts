import { api, ApiError, login } from './api'
import { t } from './i18n'
import { reload } from './live'
import { toast, type ToastExtra } from './ui/toaster'

export { toast }

type Said = string | (ToastExtra & { title: string })

/** A cancelled passkey prompt is the owner's choice, not a failure. */
export function failed(e: unknown) {
  if (e instanceof Error && e.name === 'NotAllowedError') toast.info(t('gate.cancelled'))
  else toast.error((e as Error).message)
}

/** Runs a write, asks for the passkey again if the server wants a fresh login, then reloads. */
export async function act(run: () => Promise<unknown>, done?: Said | (() => string)): Promise<boolean> {
  try {
    try {
      await run()
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'reauth')) throw e
      toast.warning(e.message)
      await login()
      await run()
    }
    const said = typeof done === 'function' ? done() : done ?? t('common.saved')
    if (typeof said === 'string') toast.success(said)
    else toast.success(said.title, said)
    reload()
    return true
  } catch (e) {
    failed(e)
    return false
  }
}

export const send = (path: string, method: string, body?: unknown, done?: string) => act(() => api(path, method, body), done)

/** `from`: the control that was pressed; the new theme opens from there. */
export function theme(next?: 'siang' | 'malam' | 'sistem', from?: Element) {
  const value = next ?? (document.documentElement.dataset.th === 'malam' ? 'siang' : 'malam')
  if (value === 'sistem') localStorage.removeItem('orbit.theme')
  else localStorage.setItem('orbit.theme', value)
  const root = document.documentElement
  const apply = () => {
    root.dataset.th = value === 'sistem' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'siang' : 'malam') : value
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', root.dataset.th === 'siang' ? '#E8EAF1' : '#121318')
  }
  const box = from?.getBoundingClientRect()
  root.style.setProperty('--tx', box ? `${box.left + box.width / 2}px` : '100%')
  root.style.setProperty('--ty', box ? `${box.top + box.height / 2}px` : '0')
  if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(apply)
  else apply()
}
