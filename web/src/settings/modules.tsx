import { Switch, SwitchThumb } from '@ui-sdk/react/switch'
import type { PageProps } from '../App'
import { send } from '../actions'
import { moduleName } from '../format'
import { t, tx } from '../i18n'
import { useLive } from '../live'
import type { GitHub, Module, Setting } from '../types'
import { Card, Empty, Load } from '../ui/kit'
import { NavLink } from '../ui/link'
import { pages } from './menu'

function Toggle({ m }: { m: Module }) {
  return <Switch className="toggle" aria-label={t('settings.moduleSwitch', { name: moduleName(m.id) })} checked={m.enabled} onCheckedChange={(on) => { send(`/api/modules/${m.id}`, 'PUT', { enabled: on }, t('settings.moduleSaved')) }}><SwitchThumb /></Switch>
}

export function Switches({ go }: PageProps) {
  const q = useLive<Module[]>('/api/modules')
  return (
    <Card quiet title={t('settings.pages.switches.label')}>
      <Load q={q}>
        {(mods) => (
          <ul className="list">
            {mods.map((m) => {
              const own = pages.find((p) => p.group === 'modules' && p.id === m.id)
              return (
                <li key={m.id}>
                  <div>
                    <strong>{moduleName(m.id)}</strong><p className="m">{tx(`settings.about.${m.id}`, '')}</p>
                    {own && <p className="m"><NavLink to={own.to} go={go}>{t('settings.openModule', { name: moduleName(m.id) })}</NavLink></p>}
                  </div>
                  <Toggle m={m} />
                </li>
              )
            })}
          </ul>
        )}
      </Load>
    </Card>
  )
}

/** The switch on top of a module's own page. Its settings follow below, and are hidden while it is off. */
const switchOf = (id: string) => function One() {
  const q = useLive<Module[]>('/api/modules')
  return (
    <Card quiet title={t('settings.module')}>
      <Load q={q}>
        {(mods) => {
          const m = mods.find((x) => x.id === id)
          return m && <ul className="list"><li><div><strong>{t('settings.moduleOn')}</strong><p className="m">{t(m.enabled ? 'settings.moduleOnNote' : 'settings.moduleOffNote')}</p></div><Toggle m={m} /></li></ul>
        }}
      </Load>
    </Card>
  )
}
export const Renewal = switchOf('renewal'), Devices = switchOf('devices'), Cloudflare = switchOf('cloudflare'), Apps = switchOf('apps'), Jev = switchOf('jev'), Mail = switchOf('mail'), Databases = switchOf('databases'), Context = switchOf('context'), Today = switchOf('today'), Security = switchOf('security'), Costs = switchOf('costs'), Office = switchOf('office'), Proven = switchOf('proof'), Gateway = switchOf('gateway')

const IGNORE = 'modules.github.ignore'

/** One switch per repository. Ignored ones that GitHub no longer lists stay here, so they can be taken back. */
function Repositories() {
  const settings = useLive<Setting[]>('/api/settings')
  const q = useLive<GitHub>('/api/m/github/list')
  const setting = settings.data?.find((s) => s.key === IGNORE)
  if (!setting) return null
  const ignored = setting.value as string[]
  const full = ignored.length >= setting.max!
  const save = (name: string, on: boolean) => send('/api/settings', 'PUT', { changes: { [IGNORE]: on ? ignored.filter((n) => n !== name) : [...ignored, name] } }, t(on ? 'settings.repoOn' : 'settings.repoOff', { name }))
  return (
    <Card quiet title={t('settings.items.modules.github.ignore.label')} note={`${t('settings.items.modules.github.ignore.label')}. ${t('settings.items.modules.github.ignore.note')}`}>
      <Load q={q}>
        {({ data }) => {
          const names = [...new Set([...(data?.repos ?? []).map((r) => r.name), ...ignored])].sort()
          return names.length ? (
            <ul className="list">
              {names.map((name) => (
                <li key={name}>
                  <div><strong>{name}</strong></div>
                  <Switch className="toggle" aria-label={t('settings.repoSwitch', { name })} checked={!ignored.includes(name)} disabled={full && !ignored.includes(name)} onCheckedChange={(on) => { void save(name, on) }}><SwitchThumb /></Switch>
                </li>
              ))}
            </ul>
          ) : <Empty>{t('settings.noRepos')}</Empty>
        }}
      </Load>
    </Card>
  )
}

const GitHubSwitch = switchOf('github')
export const Github = () => <><GitHubSwitch /><Repositories /></>
