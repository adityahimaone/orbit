import { ScrollArea, ScrollAreaContent, ScrollAreaScrollbar, ScrollAreaThumb, ScrollAreaViewport } from '@ui-sdk/react/scroll-area'
import type { ReactNode } from 'react'

/** A scrolling region with Kokpit scrollbars. The browser still does the scrolling. */
export function Scroll({ label, className = '', axis = 'vertical', children }: { label: string; className?: string; axis?: 'vertical' | 'horizontal'; children: ReactNode }) {
  return (
    <ScrollArea className={`sa ${axis} ${className}`}>
      <ScrollAreaViewport role="region" aria-label={label}>
        <ScrollAreaContent>{children}</ScrollAreaContent>
      </ScrollAreaViewport>
      <ScrollAreaScrollbar orientation={axis}><ScrollAreaThumb /></ScrollAreaScrollbar>
    </ScrollArea>
  )
}
