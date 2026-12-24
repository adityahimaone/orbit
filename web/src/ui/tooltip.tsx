import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/react/tooltip'
import type { ReactElement } from 'react'

/** Replaces the title attribute: shows on hover and on keyboard focus. */
export function Tip({ text, side, children }: { text: string; side?: 'top' | 'right' | 'bottom' | 'left'; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent className="tip" side={side}>{text}</TooltipContent>
    </Tooltip>
  )
}
