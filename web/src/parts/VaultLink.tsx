import { t } from '../i18n'
import { TextField } from '../ui/form'
import { ExtLink } from '../ui/link'
import { vaultLink } from '../vault'

export const VaultField = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
  <div className="wide"><TextField label={t('vault.link')} type="url" value={value} onChange={onChange} maxLength={500} autoComplete="off" /><p className="m">{t('vault.linkNote')}</p></div>
)

/** Opens the item on Bitwarden's own site, which asks for its own sign-in. */
export function VaultLink({ url }: { url: string }) {
  const href = url && vaultLink(url)
  return href ? <ExtLink href={href} className="btn small">{t('vault.open')}</ExtLink> : null
}
