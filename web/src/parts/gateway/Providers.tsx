// Every provider as a card: the custom ones, then the well-known ones, as 9Router lists them.
import { useState } from 'react'
import { type Card as Item, catalog } from '../../gateway-catalog'
import { withSwitch } from '../../gateway'
import { t } from '../../i18n'
import { Button } from '../../ui/button'
import { SearchBox } from '../../ui/form'
import { Icon } from '../../ui/icons'
import { Card, Empty, Segmented, Status } from '../../ui/kit'
import { NavLink } from '../../ui/link'
import { Toggle } from '../../ui/switch'
import type { Start } from '../GatewayProviders'
import { AddKey, Import } from './adding'
import { type Gateway, useChange } from './change'
import { ProviderMark } from './mark'

type Show = 'all' | 'connected' | 'off'
const formats: Record<string, string> = { chat: 'Chat', messages: 'Messages', responses: 'Responses' }

export const href = (name: string) => `/gateway/providers/${encodeURIComponent(name)}`

function State({ item }: { item: Item }) {
  if (item.state === 'connected') return <Status s="ok" label={t('gateway.cards.connected', { count: item.keys })} />
  if (item.state === 'resting') return <Status s="warn" label={t('gateway.resting')} />
  if (item.state === 'off') return <Status s="off" label={t('gateway.off')} />
  if (item.state === 'unknown') return <Status s="unknown" />
  return <span className="m">{t('gateway.cards.none')}</span>
}

function Face({ item }: { item: Item }) {
  return (
    <>
      <ProviderMark preset={item.preset} name={item.title} />
      <span className="gwcard-text">
        <strong>{item.title}</strong>
        <span className="row">
          <State item={item} />
          {item.formats.map((f) => <span key={f} className="gwpill">{formats[f] ?? f}</span>)}
        </span>
      </span>
    </>
  )
}

export function Providers(props: Gateway & { go: (to: string) => void }) {
  const { snapshot, now, live, go } = props
  const { send, can, sealing } = useChange(props)
  const turn = (name: string, on: boolean) => { const next = withSwitch(snapshot, name, on); if (next) void send(next) }
  const [search, setSearch] = useState('')
  const [show, setShow] = useState<Show>('all')
  const [adding, setAdding] = useState<Start | 'import' | null>(null)
  const all = catalog(snapshot, now, live, search)
  const pick = (l: Item[]) => l.filter((c) => show === 'all' || (show === 'off' ? c.state === 'off' : c.has && c.state !== 'off' && c.keys > 0))
  const grid = (items: Item[]) => !items.length ? <Empty>{t('gateway.cards.noMatch')}</Empty> : (
    <ul className="gwcards">
      {items.map((item) => (
        <li key={item.name} className={item.has ? 'gwswitch' : undefined}>
          {item.has ? (
            <>
              <NavLink to={href(item.name)} go={go} className={item.state === 'off' ? 'gwcard dim' : 'gwcard'}><Face item={item} /></NavLink>
              <Toggle label={t('gateway.edit.on', { name: item.title })} checked={item.state !== 'off'} disabled={!can} onChange={(on) => turn(item.name, on)} />
            </>
          ) : (
            <Button type="button" className="gwcard dim" disabled={!sealing} aria-label={t('gateway.cards.connect', { name: item.title })} onClick={() => setAdding({ preset: item.preset! })}><Face item={item} /></Button>
          )}
        </li>
      ))}
    </ul>
  )
  const add = (kind: 'chat' | 'messages') => (
    <Button type="button" className="btn small" disabled={!sealing} onClick={() => setAdding({ custom: kind })}>
      <Icon name="plus" size={14} />{t(kind === 'chat' ? 'gateway.cards.addOpenAI' : 'gateway.cards.addAnthropic')}
    </Button>
  )
  return (
    <>
      <div className="gwbar">
        <SearchBox label={t('gateway.cards.search')} placeholder={t('gateway.cards.search')} value={search} onChange={setSearch} />
        <Segmented label={t('gateway.cards.filter')} value={show} onChange={setShow} options={[['all', t('gateway.log.all')], ['connected', t('gateway.cards.filterConnected')], ['off', t('gateway.off')]]} />
        {!!snapshot.seal_key && <Button type="button" className="btn small" disabled={!sealing} onClick={() => setAdding('import')}>{t('gateway.import.open')}</Button>}
      </div>
      {!snapshot.seal_key && <p className="m">{t('gateway.addProvider')}</p>}
      <Card title={t('gateway.cards.custom')} note={t('gateway.cards.customNote')} actions={snapshot.seal_key ? <div className="row">{add('messages')}{add('chat')}</div> : undefined}>
        {grid(pick(all.custom))}
      </Card>
      <Card title={t('gateway.cards.known')} note={t('gateway.add.note')}>{grid(pick(all.known))}</Card>
      {adding === 'import' && <Import snapshot={snapshot} send={send} onClose={() => setAdding(null)} />}
      {adding && adding !== 'import' && <AddKey snapshot={snapshot} send={send} start={adding} onClose={() => setAdding(null)} />}
    </>
  )
}
