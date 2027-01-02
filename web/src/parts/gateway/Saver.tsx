// The token saver, one switch for each combo.
import { withCombo } from '../../gateway'
import { t } from '../../i18n'
import { Card, Empty } from '../../ui/kit'
import { Toggle } from '../../ui/switch'
import { type Gateway, useChange } from './change'

export function Saver(props: Gateway) {
  const { snapshot } = props
  const { can, send } = useChange(props)
  return (
    <Card title={t('gateway.saver.title')} note={t('gateway.saver.note')}>
      {!snapshot.combos.length ? <Empty>{t('gateway.noCombos')}</Empty> : (
        <ul className="list">
          {snapshot.combos.map((c) => (
            <li key={c.name}>
              <div><p className="gwmono"><strong>{c.name}</strong></p><p className="m">{t(c.compact ? 'gateway.saver.isOn' : 'gateway.saver.isOff')}</p></div>
              <Toggle label={t('gateway.saver.on', { name: c.name })} checked={c.compact} disabled={!can} onChange={(compact) => { const next = withCombo(snapshot, { ...c, compact }); if (next) void send(next) }} />
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
