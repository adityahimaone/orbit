// Notifications of this browser: whether it can have them, has them, and how to switch them.
import { useCallback, useEffect, useState } from 'react'
import { act } from './actions'
import { api } from './api'
import { t } from './i18n'

export type Device = { id: string; agent: string; created_at: number; sent_at: number; error: string }
export type Push = { ready: boolean; devices: Device[] }
/** `install`: an iPhone or iPad only allows it once Orbit is on the home screen. */
export type Here = 'checking' | 'unsupported' | 'install' | 'blocked' | 'off' | 'on'

const able = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
const current = async () => (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription() ?? null
const idOf = async (endpoint: string) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint)))].slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('')

async function enable() {
  // Asked first, while the click still counts: Safari and Firefox refuse the question later on.
  if ((await Notification.requestPermission()) !== 'granted') throw new Error(t('push.denied'))
  const { key } = await api<{ key: string }>('/api/push/start', 'POST')
  await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' })
  const { pushManager } = await navigator.serviceWorker.ready
  const options = { userVisibleOnly: true, applicationServerKey: key }
  // One made for an older key can not be used with the new one.
  const subscription = await pushManager.subscribe(options).catch(async () => {
    await (await pushManager.getSubscription())?.unsubscribe()
    return pushManager.subscribe(options)
  })
  await api('/api/push', 'POST', { subscription: subscription.toJSON() })
}

export function usePush(push: Push | null) {
  const [here, setHere] = useState<Here>('checking')
  const [mine, setMine] = useState('')
  const look = useCallback(async () => {
    if (!push) return
    if (!able()) return setHere(/iPhone|iPad/.test(navigator.userAgent) ? 'install' : 'unsupported')
    const sub = await current().catch(() => null)
    const id = sub ? await idOf(sub.endpoint) : ''
    setMine(id)
    setHere(Notification.permission === 'denied' ? 'blocked' : id && push.devices.some((d) => d.id === id) ? 'on' : 'off')
  }, [push])
  useEffect(() => { void look() }, [look])
  return {
    here, mine,
    on: async () => { await act(enable, t('push.isOn')); await look() },
    off: async (id: string) => {
      await act(async () => {
        await api(`/api/push/${id}`, 'DELETE')
        if (id === mine) await (await current())?.unsubscribe()
      }, t('push.isOff'))
    },
  }
}
