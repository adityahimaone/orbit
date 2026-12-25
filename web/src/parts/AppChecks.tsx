import { t } from '../i18n'
import type { Connection, Tools } from '../types'
import { Brand } from '../ui/brand'
import { Option } from '../ui/checkbox'

/** The connected accounts as a list with their logos, each on or off. */
export function AppChecks({ shown, data, on, set }: { shown: Connection[]; data: Tools; on: ReadonlySet<string>; set: (next: ReadonlySet<string>) => void }) {
  return (
    <ul className="list appchecks">
      {shown.map((c) => {
        const toggle = (yes: boolean) => { const next = new Set(on); if (yes) next.add(c.id); else next.delete(c.id); set(next) }
        const count = data.tools.filter((x) => x.connection === c.id && x.state !== 'gone').length
        return (
          <li key={c.id}>
            <Option label={c.name} checked={on.has(c.id)} onChange={toggle}>
              <span className="appline"><Brand app={c.app} name={c.name} /><span><strong>{c.name}</strong><span className="m">{t('tools.count', { count })}{c.enabled ? '' : ` · ${t('tools.off')}`}</span></span></span>
            </Option>
          </li>
        )
      })}
    </ul>
  )
}
