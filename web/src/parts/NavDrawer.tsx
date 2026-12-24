import { Drawer, DrawerBackdrop, DrawerClose, DrawerContent, DrawerTitle } from '@ui-sdk/react/drawer'
import { t } from '../i18n'
import { Logo } from '../Logo'
import { Tree } from '../Sidebar'
import { Button } from '../ui/button'
import { Icon } from '../ui/icons'

/** The whole menu on a phone. */
export default function NavDrawer({ onClose, onLock, hasPin, ...tree }: { onClose: () => void; onLock: () => void; hasPin: boolean; url: string; go: (to: string) => void; count: (module?: string) => number }) {
  return (
    <Drawer open side="left" onOpenChange={(open) => !open && onClose()}>
      <DrawerBackdrop />
      <DrawerContent className="navdrawer">
        <DrawerTitle className="sr">{t('nav.moreTitle')}</DrawerTitle>
        <div className="sidehead"><Logo size={30} /><DrawerClose className="icon" aria-label={t('common.close')}><Icon name="x" size={16} /></DrawerClose></div>
        <nav className="sidescroll tall-nav" aria-label={t('app.mainNav')}><Tree {...tree} /></nav>
        <div className="sidefoot"><Button type="button" className="icon" onClick={onLock}><Icon name="lock" size={16} />{t(hasPin ? 'nav.lockNow' : 'nav.signOut')}</Button></div>
      </DrawerContent>
    </Drawer>
  )
}
