import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/react/menu'
import type { ReactNode } from 'react'
import { send, theme } from '../actions'
import { t } from '../i18n'
import { Icon } from '../ui/icons'

export default function AccountMenu({ go, onLock, hasPin, children }: { go: (to: string) => void; onLock: () => void; hasPin: boolean; children: ReactNode }) {
  return (
    <Menu defaultOpen>
      <MenuTrigger className="account" aria-label={t('nav.menu')}>{children}</MenuTrigger>
      <MenuContent align="start">
        <MenuItem onSelect={() => theme()}><Icon name="sun" size={16} />{t('nav.theme')}</MenuItem>
        <MenuItem onSelect={() => go('/settings/general/language')}><Icon name="edit" size={16} />{t('nav.set.appearance')}</MenuItem>
        <MenuItem onSelect={() => go('/settings/security')}><Icon name="key" size={16} />{t('nav.set.security')}</MenuItem>
        <MenuItem onSelect={onLock}><Icon name="lock" size={16} />{t(hasPin ? 'nav.lockNow' : 'nav.signOut')}</MenuItem>
        <MenuItem onSelect={() => { void send('/api/lockdown', 'PUT', { on: true }, t('nav.lockdownOn')) }}><Icon name="shield" size={16} />{t('nav.lockdown')}</MenuItem>
        <p className="m">{t('nav.autoLock')}</p>
      </MenuContent>
    </Menu>
  )
}
