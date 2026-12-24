import { api } from './api'

export async function lock(hasPin: boolean, reloadAuth: () => void) {
  await api(hasPin ? '/api/auth/lock' : '/api/auth/logout', 'POST').catch(() => {})
  reloadAuth()
}
