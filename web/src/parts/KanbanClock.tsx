import { useEffect, useState } from 'react'

/** How long a run has been going, or took. */
export function Clock({ from, to }: { from: number; to: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (to) return
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [to])
  if (!from) return null
  const s = Math.max(0, Math.floor((to || now / 1000) - from))
  const rest = `${String(Math.floor(s / 60) % 60).padStart(s >= 3600 ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`
  return <span className="num">{s >= 3600 ? `${Math.floor(s / 3600)}:${rest}` : rest}</span>
}
