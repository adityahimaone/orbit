import { api, ApiError, login } from './api'
import { t } from './i18n'
import { reload } from './live'
import { toast } from './ui/toaster'

export { toast }

/** Runs a write, asks for the passkey again if the server wants a fresh login, then reloads. */
export async function act(run: () => Promise<unknown>, done?: string): Promise<boolean> {
  try {
    try {
      await run()
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'reauth')) throw e
      toast(e.message)
      await login()
      await run()
    }
    toast(done ?? t('common.saved'))
    reload()
    return true
  } catch (e) {
    toast(e instanceof Error && e.name === 'NotAllowedError' ? t('gate.cancelled') : (e as Error).message)
    return false
  }
}

export const send = (path: string, method: string, body?: unknown, done?: string) => act(() => api(path, method, body), done)

export function theme(next?: 'siang' | 'malam' | 'sistem') {
  const value = next ?? (document.documentElement.dataset.th === 'malam' ? 'siang' : 'malam')
  if (value === 'sistem') localStorage.removeItem('orbit.theme')
  else localStorage.setItem('orbit.theme', value)
  document.documentElement.dataset.th = value === 'sistem' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'siang' : 'malam') : value
}
