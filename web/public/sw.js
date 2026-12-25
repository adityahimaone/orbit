// Shows notifications while Orbit is closed. It keeps no copy of any page or data, so signing out leaves nothing behind.
addEventListener('install', () => skipWaiting())
addEventListener('activate', (e) => e.waitUntil(clients.claim()))

const inside = (href) => {
  const url = new URL(typeof href === 'string' ? href : '/', location.origin)
  return url.origin === location.origin ? url.href : location.origin
}

addEventListener('push', (e) => {
  let m = {}
  try { m = e.data.json() } catch { /* A browser stops deliveries that show nothing, so something is shown. */ }
  e.waitUntil(registration.showNotification(m.title || 'Orbit', { body: m.body || '', tag: m.tag, silent: !!m.silent, icon: '/icon-192.png', badge: '/badge.png', data: { href: inside(m.href) } }))
})

addEventListener('notificationclick', (e) => {
  e.notification.close()
  const { href } = e.notification.data
  e.waitUntil((async () => {
    const [open] = await clients.matchAll({ type: 'window' })
    if (open) {
      const there = await open.navigate(href).catch(() => null)
      if (there) return there.focus()
    }
    return clients.openWindow(href)
  })())
})
