// The Gateway pages of Orbit, served by orbit-gateway itself.
import { useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { api } from '../src/api'
import { Boundary } from '../src/Boundary'
import { withoutSocket } from '../src/live'
import { groupOfPath } from '../src/groups'
import { gatewayWords, type Lang, pageWords, patchWords, savedLang, setLang, t, useLang } from '../src/i18n'
import Gateway from '../src/pages/Gateway'
import { Button } from '../src/ui/button'
import { SecretField, Wrong } from '../src/ui/form'
import { Segmented, Skeleton } from '../src/ui/kit'
import { NavLink } from '../src/ui/link'
import { Toasts } from '../src/ui/toaster'
import { setBase } from './base'
import * as words from './words'
import '../src/theme.css'
import './standalone.css'

withoutSocket()

const menu = [['', 'nav.gwEndpoint'], ['/providers', 'nav.gwProviders'], ['/combos', 'nav.gwCombos'], ['/usage', 'nav.gwUsage'], ['/quota', 'nav.gwQuota'], ['/token-saver', 'nav.gwSaver'], ['/cli-tools', 'nav.gwTools']] as const

async function speak(next: Lang) {
  await setLang(next)
  await Promise.all([pageWords(), gatewayWords()])
  patchWords('en', words.en)
  if (next === 'id') patchWords('id', words.id)
}

function theme(next?: string) {
  const th = next ?? localStorage.getItem('orbit.theme') ?? (matchMedia('(prefers-color-scheme: light)').matches ? 'siang' : 'malam')
  if (next) localStorage.setItem('orbit.theme', next)
  document.documentElement.dataset.th = th
  return th
}

function SignIn({ onDone }: { onDone: () => void }) {
  const own = words.own[useLang()]
  const [token, setToken] = useState('')
  const [wrong, setWrong] = useState(false)
  const open = () => api('/api/ui/login', 'POST', { token }).then(onDone, () => setWrong(true))
  return (
    <main className="signin">
      <form className="card" onSubmit={(e) => { e.preventDefault(); if (token.trim()) void open() }}>
        <h1>{own.title}</h1>
        <p className="m">{own.lead}</p>
        <SecretField label={own.token} value={token} onChange={(v) => { setToken(v); setWrong(false) }} autoFocus />
        <Wrong id="signin-wrong" text={wrong ? own.wrong : undefined} />
        <Button type="submit" className="primary" disabled={!token.trim()}>{own.open}</Button>
      </form>
    </main>
  )
}

function App() {
  const language = useLang()
  const own = words.own[language]
  const [auth, setAuth] = useState<'checking' | 'in' | 'out'>('checking')
  const [url, setUrl] = useState(() => (location.pathname.startsWith('/gateway') ? location.pathname : '/gateway'))
  const [th, setTh] = useState(() => theme())
  const check = useCallback(() => {
    api<{ base: string }>('/api/ui/session').then((s) => { setBase(s.base); setAuth('in') }, () => setAuth('out'))
  }, [])
  useEffect(() => {
    check()
    const pop = () => setUrl(location.pathname)
    const out = () => setAuth('out')
    addEventListener('popstate', pop)
    addEventListener('orbit:auth', out)
    return () => { removeEventListener('popstate', pop); removeEventListener('orbit:auth', out) }
  }, [check])
  const go = (to: string) => { history.pushState(null, '', to); setUrl(to); scrollTo(0, 0) }

  if (auth === 'checking') return <Skeleton />
  return (
    <>
      {auth === 'out' ? <SignIn onDone={check} /> : (
        <div className="standalone">
          <header>
            <strong>orbit-gateway</strong>
            <div className="row">
              <Segmented label={own.language} value={language} onChange={(l) => { void speak(l) }} options={[['en', 'EN'], ['id', 'ID']]} />
              <Segmented label={own.theme} value={th === 'siang' ? 'siang' : 'malam'} onChange={(v) => setTh(theme(v))} options={[['siang', own.light], ['malam', own.dark]]} />
              <Button type="button" className="btn small" onClick={() => { void api('/api/ui/logout', 'POST', {}).then(() => setAuth('out')) }}>{own.out}</Button>
            </div>
          </header>
          <nav aria-label={own.menu}>
            {menu.map(([path, label]) => {
              const to = `/gateway${path}`
              const on = path ? url === to || url.startsWith(`${to}/`) : url === to
              return <NavLink key={path} className={on ? 'navlink on' : 'navlink'} to={to} go={go} current={on}>{t(label)}</NavLink>
            })}
          </nav>
          <main data-group={groupOfPath(url)}><Gateway url={url} go={go} hasPin={false} reloadAuth={check} /></main>
        </div>
      )}
      <Toasts />
    </>
  )
}

void speak(savedLang()).then(() => createRoot(document.getElementById('root')!).render(<Boundary full><App /></Boundary>))
