import { Drawer, DrawerBackdrop, DrawerContent, DrawerTitle } from '@ui-sdk/react/drawer'
import type { ReactNode } from 'react'

export default function MoreSheet({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  return (
    <Drawer open onOpenChange={(open) => !open && onClose()}>
      <DrawerBackdrop />
      <DrawerContent className="sheet">
        <DrawerTitle>Menu lainnya</DrawerTitle>
        {children}
      </DrawerContent>
    </Drawer>
  )
}
