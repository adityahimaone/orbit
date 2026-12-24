import { api, ApiError, login } from './api'
import { reload } from './live'
import { toast } from './ui/toaster'

export { toast }

/** Runs a write, asks for the passkey again if the server wants a fresh login, then reloads. */
export async function act(run: () => Promise<unknown>, done = 'Tersimpan.'): Promise<boolean> {
  try {
    try {
      await run()
    } catch (e) {
      if (!(e instanceof ApiError && e.message === 'reauth')) throw e
      toast('Konfirmasi dengan passkey dulu.')
      await login()
      await run()
    }
    toast(done)
    reload()
    return true
  } catch (e) {
    toast(e instanceof Error && e.name === 'NotAllowedError' ? 'Passkey dibatalkan.' : (e as Error).message)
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
