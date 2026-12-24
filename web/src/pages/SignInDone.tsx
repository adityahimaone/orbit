import { useEffect, useState } from 'react'
import { api } from '../api'
import type { PageProps } from '../App'
import { t } from '../i18n'
import { Button } from '../ui/button'
import { PageHeader, Skeleton } from '../ui/kit'

// A language change draws the page anew, but the answer works only once.
let running: { state: string; done: Promise<{ id: string }> } | undefined

/** Where another service sends the browser back after a sign-in. */
export default function SignInDone({ go, url }: PageProps) {
  const [error, setError] = useState('')
  useEffect(() => {
    const q = new URLSearchParams(url.split('?')[1])
    const state = q.get('state') ?? ''
    // The code should not stay in the address bar or the history.
    history.replaceState(null, '', '/tools')
    if (running?.state !== state) running = { state, done: api('/api/m/tools/sign-in/finish', 'POST', { state, code: q.get('code') ?? undefined, iss: q.get('iss') ?? undefined }) }
    let here = true
    running.done.then(() => { if (here) go('/tools?tab=accounts') }, (e: Error) => { if (here) setError(e.message) })
    return () => { here = false }
  }, [])
  return (
    <>
      <PageHeader title={t(error ? 'mcp.failedTitle' : 'mcp.finishing')} lead={error} />
      {error ? <div className="row"><Button type="button" className="primary" onClick={() => go('/tools?tab=accounts')}>{t('mcp.back')}</Button></div> : <Skeleton rows={4} />}
    </>
  )
}
