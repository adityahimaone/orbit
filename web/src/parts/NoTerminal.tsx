// Why there is no shell button: the hosts are named on the computer that runs ssh.
import { useState } from 'react'
import { t } from '../i18n'
import { Button } from '../ui/button'
import { Icon } from '../ui/icons'

export default function NoTerminal({ name }: { name: string }) {
  const [open, setOpen] = useState(false)
  const user = 'user'
  const id = name.toLowerCase().replace(/[^a-z0-9-]+/g, '-')
  const line = `"terminals": [{ "id": "${id}", "device": "${name}", "ssh": "${user}@${name}" }]`
  return (
    <div className="termbar">
      <div className="row">
        <Button type="button" className="btn termopen" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="terminal" size={16} />{t('net.term.setUp')}<Icon name={open ? 'up' : 'down'} size={16} /></Button>
      </div>
      {open && (
        <>
          <p className="m">{t('net.term.how', { name })}</p>
          <pre className="definition">{line}</pre>
        </>
      )}
    </div>
  )
}
