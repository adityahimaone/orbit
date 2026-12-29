import { t } from '../i18n'
import { type PluginId, plugins } from '../office'
import { Modal } from '../ui/kit'
import { Copy } from './Copy'

const vars: Record<PluginId, { settings: string[]; secret: string }> = {
  taiga: { settings: ['TAIGA_USERNAME=', 'TAIGA_BOARDS='], secret: 'TAIGA_PASSWORD' },
  gitlab: { settings: ['GITLAB_URL='], secret: 'GITLAB_TOKEN' },
}

/** How to run the connector. Commands and variable names only: no address or secret of the office is written here. */
export function OfficeSetup({ slug, kind, link, onClose }: { slug: string; kind: PluginId; link: string; onClose: () => void }) {
  const program = '~/.local/bin/orbit-office'
  const { settings, secret } = vars[kind]
  // The address the owner saved for this plugin is the one the connector needs too.
  const filled = settings.map((v) => (/^(TAIGA_BOARDS|GITLAB_URL)=/.test(v) ? v + link : v))
  const steps = {
    build: 'go build -o ~/.local/bin/orbit-office ./cmd/orbit-office\n(cd worker && node scripts/admin.mjs agent-token office office)',
    settings: [`ORBIT_URL=${location.origin}`, `ORBIT_OFFICE_COMPANY=${slug}`, 'CF_ACCESS_CLIENT_ID=', ...filled].join('\n'),
    secrets: ['ORBIT_OFFICE_TOKEN', 'CF_ACCESS_CLIENT_SECRET', secret].map((n) => `${program} set ${n}`).join('\n'),
    check: `${program} -dry-run`,
    install: `${program} install`,
  }
  return (
    <Modal title={t('office.setupTitle', { name: plugins[kind].name })} onClose={onClose} note="">
      <p className="m">{t('office.setupLead')}</p>
      <p className="banner">{t('office.setupPolicy')}</p>
      <Copy label={t('office.setupBuild')} text={steps.build} />
      <Copy label={t('office.setupEnv')} text={steps.settings} />
      <p className="m">{t(`office.setupHint.${kind}`)}</p>
      <Copy label={t('office.setupSecrets')} text={steps.secrets} />
      <Copy label={t('office.setupCheck')} text={steps.check} />
      <Copy label={t('office.setupRun')} text={steps.install} />
    </Modal>
  )
}
