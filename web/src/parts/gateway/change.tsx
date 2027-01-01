// Sending a change of the gateway's settings: a passkey signs it, and the gateway takes one at a time.
import { act } from '../../actions'
import { api } from '../../api'
import { type Change, changeText, type GatewaySnapshot, type Overrides, settling } from '../../gateway'
import { t } from '../../i18n'
import { useLive } from '../../live'
import { Card, Load } from '../../ui/kit'
import { Copy } from '../Copy'
import { sign } from '../passkeySign'

export type Control = { keys: string[]; last: Change | null }
/** `live` is false while the report is old: what it says is then not shown as true now. */
export type Gateway = { snapshot: GatewaySnapshot; control: Control; now: number; live: boolean }

export function useChange({ snapshot, control, now, live }: Gateway) {
  // One change at a time: a second one would be made without the first.
  const waiting = settling(snapshot, control.last)
  const can = live && !!snapshot.gateway_id && !waiting
  /** The gateway only takes a change signed later than the one before. */
  const send = (o: Overrides) => act(async () => {
    const text = changeText(Math.max(now, (snapshot.overrides.at ?? 0) + 1), o)
    await api('/api/m/gateway/change', 'POST', { gateway_id: snapshot.gateway_id, text, proof: await sign(snapshot.gateway_id, control.keys, text) })
  }, t('gateway.edit.sent'))
  return { can, waiting, send, sealing: can && !!snapshot.seal_key }
}

const errors = ['proof', 'expired', 'invalid', 'not_stored', 'replaced']

/** What became of the last change, where the buttons that make one are. */
export function LastChange({ control: { last }, live, snapshot }: Gateway) {
  if (!live || !snapshot.gateway_id || !last) return null
  return (
    <p className="m" role="status">
      {last.state === 'refused' ? t('gateway.edit.refused', { reason: t(`gateway.edit.error.${(errors.includes(last.error) ? last.error : 'invalid') as 'proof'}`) }) : t(`gateway.edit.${last.state}`)}
    </p>
  )
}

/** How to let Orbit make changes, until the owner has run that on the gateway's machine. */
export function Setup({ snapshot }: { snapshot: GatewaySnapshot }) {
  return snapshot.gateway_id ? null : <ManageCode />
}

const command = (code: string) => `orbit-gateway manage ${code}`

function ManageCode() {
  const q = useLive<{ code: string; passkeys: string[] }>('/api/m/gateway/manage-code')
  return (
    <Card title={t('gateway.edit.title')} note={t('gateway.edit.off')}>
      <Load q={q}>
        {({ code, passkeys }) => (
          <div className="pad linksetup">
            <Copy label={t('gateway.edit.command')} text={command(code)} />
            <p className="m">{t('gateway.edit.passkeys', { list: passkeys.join(', ') })}</p>
          </div>
        )}
      </Load>
    </Card>
  )
}
