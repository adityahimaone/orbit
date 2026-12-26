// The only place an iframe is rendered: locked-down sandbox for untrusted email HTML.
import { useMemo } from 'react'
import { prepareEmailDocument } from '../mailHtml'

export function MailFrame({ html, label, blockedLabel }: { html: string; label: string; blockedLabel?: (count: number) => string }) {
  const { srcDoc, blockedImages } = useMemo(() => prepareEmailDocument(html), [html])
  return (
    <div className="mailframe-wrap">
      {blockedImages > 0 && blockedLabel && <p className="mailframe-note m">{blockedLabel(blockedImages)}</p>}
      <iframe
        className="mailframe"
        aria-label={label}
        sandbox="allow-popups allow-popups-to-escape-sandbox"
        referrerPolicy="no-referrer"
        srcDoc={srcDoc}
      />
    </div>
  )
}
