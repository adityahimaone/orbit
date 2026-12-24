import { Drawer, DrawerBackdrop, DrawerContent, DrawerTitle } from '@ui-sdk/react/drawer'
import type { ReactNode } from 'react'
import { t } from '../i18n'

export default function MoreSheet({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  return (
    <Drawer open onOpenChange={(open) => !open && onClose()}>
      <DrawerBackdrop />
      <DrawerContent className="sheet">
        <DrawerTitle>{t('nav.moreTitle')}</DrawerTitle>
        {children}
      </DrawerContent>
    </Drawer>
  )
}
