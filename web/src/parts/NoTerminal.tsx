// Why there is no shell button: the hosts are named on the computer that runs ssh.
import { t } from '../i18n'
import { Card } from '../ui/kit'

export default function NoTerminal({ name }: { name: string }) {
  const user = 'user'
  const id = name.toLowerCase().replace(/[^a-z0-9-]+/g, '-')
  const line = `"terminals": [{ "id": "${id}", "device": "${name}", "ssh": "${user}@${name}" }]`
  return (
    <Card title={t('net.term.heading')} note={t('net.term.off')}>
      <p className="m pad">{t('net.term.how', { name })}</p>
      <pre className="definition">{line}</pre>
    </Card>
  )
}
