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
  // A dot on the icon of the installed app until it is opened, which then shows the number.
  navigator.setAppBadge?.().catch(() => {})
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

// Without a connection the installed app says so instead of showing the browser's error. Nothing is kept for this.
const OFFLINE = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Orbit is offline</title><body style="margin:0;min-height:100vh;display:grid;place-content:center;gap:8px;text-align:center;font:16px system-ui;background:#121318;color:#fff"><strong>Orbit is offline</strong><a href="" style="color:#9fb0ff">Try again</a>'
addEventListener('fetch', (e) => {
  if (e.request.mode === 'navigate') e.respondWith(fetch(e.request).catch(() => new Response(OFFLINE, { status: 503, headers: { 'content-type': 'text/html; charset=utf-8' } })))
})
