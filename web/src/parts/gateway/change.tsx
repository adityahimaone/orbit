// Sending a change of the gateway's settings: a passkey signs it, and the page shows it at once.
import { act } from '../../actions'
import { api } from '../../api'
import { type Change, changeText, type GatewaySnapshot, type Overrides, settling } from '../../gateway'
import { t } from '../../i18n'
import { useLive } from '../../live'
import { Card, Load } from '../../ui/kit'
import { Copy } from '../Copy'
import { sign } from '../passkeySign'

export type Control = { keys: string[]; last: Change | null }
/**
 * `snapshot` has the last signed change in it already, `reported` is what the gateway itself said.
 * `live` is false while the report is old: what it says is then not shown as true now.
 */
export type Gateway = { snapshot: GatewaySnapshot; reported: GatewaySnapshot; control: Control; now: number; live: boolean }

export function useChange({ snapshot, control, now, live }: Gateway) {
  // Only when the last change could not be laid over the report: another one would drop it.
  const can = live && !!snapshot.gateway_id && !settling(snapshot, control.last)
  /** The gateway only takes a change signed later than the one before. */
  const send = (o: Overrides) => act(async () => {
    const text = changeText(Math.max(now, (snapshot.overrides.at ?? 0) + 1), o)
    await api('/api/m/gateway/change', 'POST', { gateway_id: snapshot.gateway_id, text, proof: await sign(snapshot.gateway_id, control.keys, text) })
  }, t('gateway.edit.sent'))
  return { can, send, sealing: can && !!snapshot.seal_key }
}

const errors = ['proof', 'expired', 'invalid', 'not_stored', 'replaced']

/** Only while there is something to know: a change on its way, or one that failed. */
export function LastChange({ control: { last }, reported }: Gateway) {
  if (!reported.gateway_id || !last) return null
  if (last.state === 'refused') return <p className="gwnote wrong" role="alert">{t('gateway.edit.refused', { reason: t(`gateway.edit.error.${(errors.includes(last.error) ? last.error : 'invalid') as 'proof'}`) })}</p>
  return settling(reported, last) ? <p className="gwnote m" role="status"><i className="gwspin" aria-hidden="true" />{t('gateway.edit.pending')}</p> : null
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
