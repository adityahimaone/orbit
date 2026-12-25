// How one connection is added to an assistant: pick the assistant, then follow its steps.
import { useState } from 'react'
import { clientOf, agentPrompt, mcpUrl, snippet, VARIABLES, type ClientId } from '../agentClients'
import { api } from '../api'
import { act } from '../actions'
import { t, tx } from '../i18n'
import type { HubAgent } from '../types'
import { Brand } from '../ui/brand'
import { Button } from '../ui/button'
import { Confirm, Modal, Segmented } from '../ui/kit'
import { ExtLink } from '../ui/link'
import { Clients } from './Clients'
import { Copy } from './Copy'

type Tab = 'steps' | 'url' | 'prompt' | 'token'
const LINKS: Partial<Record<ClientId, string>> = { claude: 'https://claude.ai/settings/connectors', chatgpt: 'https://chatgpt.com/plugins' }

export default function Connect({ agent: a, token: first, onClose }: { agent: HubAgent; token?: string; onClose: () => void }) {
  const [id, setId] = useState<ClientId>(clientOf(a.client || 'claude-code').id)
  const [tab, setTab] = useState<Tab>('steps')
  const [token, setToken] = useState(first)
  const [browser, setBrowser] = useState(a.browser)
  const [asking, setAsking] = useState<'token' | 'browser' | null>(null)
  const client = clientOf(id)
  const url = mcpUrl(location.origin, a.id)
  const base = `/api/m/tools/agents/${a.id}`
  const newToken = () => act(async () => { const r = await api<{ token: string }>(`${base}/token`, 'POST'); setToken(r.token); setBrowser(false); setTab('token') }, t('common.saved'))
  const useBrowser = () => act(async () => { await api(`${base}/browser`, 'POST'); setToken(undefined); setBrowser(true) }, t('common.saved'))

  if (asking === 'token') return <Confirm title={t('agents.newTokenTitle', { name: a.name })} text={t('agents.newTokenText')} action={t('agents.newToken')} onClose={() => setAsking(null)} onYes={newToken} />
  if (asking === 'browser') return <Confirm title={t('agents.browserTitle', { name: a.name })} text={t('agents.browserText')} action={t('agents.browser')} safe onClose={() => setAsking(null)} onYes={useBrowser} />

  const needsBrowser = client.way === 'browser' && !browser
  return (
    <Modal title={t('connect.title', { name: a.name })} onClose={onClose} className="wideform">
      {first && <p className="note">{t('connect.made')}</p>}
      <Clients value={id} onChange={setId} />
      <Segmented label={t('connect.view')} value={tab} onChange={setTab} options={(['steps', 'url', 'prompt', 'token'] as const).map((v) => [v, t(`connect.tabs.${v}`)] as const)} />
      {tab === 'url' && <Copy label={t('agents.address')} text={url} />}
      {tab === 'prompt' && <><p className="m">{t('connect.promptNote')}</p><Copy label={t('connect.tabs.prompt')} text={agentPrompt(url, browser)} /></>}
      {tab === 'token' && (
        <>
          {token ? <><p>{t('agents.tokenOnce')}</p><Copy label={VARIABLES[0]} text={token} /></> : <p>{t(browser ? 'connect.noToken' : 'connect.tokenGone')}</p>}
          <p className="m">{t('agents.accessNote')}</p>
          <div className="row">
            <Button type="button" className="btn small" onClick={() => setAsking('token')}>{t('agents.newToken')}</Button>
            {!browser && <Button type="button" className="btn small" onClick={() => setAsking('browser')}>{t('agents.browser')}</Button>}
          </div>
        </>
      )}
      {tab === 'steps' && (
        <>
          <div className="appline"><Brand app={id} name={client.name} /><div><strong>{t('connect.addTo', { name: id === 'other' ? t('connect.yourAgent') : client.name })}</strong>{client.state && <p className="warnink">{t(`connect.state.${client.state}`)}</p>}</div></div>
          {needsBrowser && (
            <>
              <p>{t('connect.needsBrowser')}</p>
              <div className="row"><Button type="button" className="primary small" onClick={() => setAsking('browser')}>{t('agents.browser')}</Button></div>
            </>
          )}
          <ol className="steps">
            {[1, 2, 3, 4].map((n) => tx(`connect.steps.${id}.s${n}`, '', { file: client.file })).filter(Boolean).map((line) => <li key={line}>{line}</li>)}
          </ol>
          {LINKS[id] && <p><ExtLink href={LINKS[id]!}>{t('connect.open', { name: client.name })}</ExtLink></p>}
          {!needsBrowser && <Copy label={client.file ?? (id === 'claude-code' && !browser ? t('connect.command') : t('agents.address'))} text={id === 'muse' ? agentPrompt(url, browser) : snippet(id, url, browser)} />}
          {client.way === 'token' && browser && <p className="note">{t('connect.isBrowser')}</p>}
        </>
      )}
      <div className="row end"><Button type="button" className="primary" onClick={onClose}>{t('agents.done')}</Button></div>
    </Modal>
  )
}

