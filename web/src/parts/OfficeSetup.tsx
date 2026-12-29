import { t } from '../i18n'
import { type PluginId, plugins } from '../office'
import { Modal } from '../ui/kit'
import { Copy } from './Copy'

const vars: Record<PluginId, string[]> = {
  taiga: ['TAIGA_URL=', 'TAIGA_USERNAME=', 'TAIGA_PASSWORD=', 'TAIGA_PROJECT='],
  gitlab: ['GITLAB_URL=', 'GITLAB_TOKEN='],
}

/** How to run the connector. Commands and variable names only: no address or secret of the office is written here. */
export function OfficeSetup({ slug, kind, onClose }: { slug: string; kind: PluginId; onClose: () => void }) {
  const env = [`ORBIT_URL=${location.origin}`, 'ORBIT_OFFICE_TOKEN=', 'CF_ACCESS_CLIENT_ID=', 'CF_ACCESS_CLIENT_SECRET=', `ORBIT_OFFICE_COMPANY=${slug}`, 'ORBIT_OFFICE_TITLES=0', ...vars[kind]].join('\n')
  const run = 'go run ./cmd/orbit-office -env ~/.config/orbit-office.env'
  const commands = { token: 'cd worker && node scripts/admin.mjs agent-token office office', run: `${run} -dry-run\n${run}` }
  return (
    <Modal title={t('office.setupTitle', { name: plugins[kind].name })} onClose={onClose} note="">
      <p className="m">{t('office.setupLead')}</p>
      <p className="banner">{t('office.setupPolicy')}</p>
      <Copy label={t('office.setupToken')} text={commands.token} />
      <Copy label={t('office.setupEnv')} text={env} />
      <Copy label={t('office.setupRun')} text={commands.run} />
    </Modal>
  )
}
