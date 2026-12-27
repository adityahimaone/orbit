import { Drawer, DrawerBackdrop, DrawerClose, DrawerContent, DrawerTitle } from '@ui-sdk/react/drawer'
import type { ReactNode } from 'react'
import { t } from '../i18n'
import { Icon } from './icons'

/** A panel from the right edge for one record's details. */
export function SidePanel({ title, onClose, children, className = '' }: { title: string; onClose: () => void; children: ReactNode; className?: string }) {
  return (
    <Drawer open side="right" onOpenChange={(open) => !open && onClose()}>
      <DrawerBackdrop />
      <DrawerContent className={`panel ${className}`}>
        <header>
          <DrawerTitle>{title}</DrawerTitle>
          <DrawerClose className="icon" aria-label={t('common.close')}><Icon name="x" size={16} /></DrawerClose>
        </header>
        {children}
      </DrawerContent>
    </Drawer>
  )
}
