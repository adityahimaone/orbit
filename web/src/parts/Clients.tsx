import { clients, type ClientId } from '../agentClients'
import { t } from '../i18n'
import { Brand } from '../ui/brand'
import { Button } from '../ui/button'

/** The assistants as tiles; one is chosen. */
export function Clients({ value, onChange }: { value: ClientId | ''; onChange: (id: ClientId) => void }) {
  return (
    <div className="clients" role="group" aria-label={t('connect.assistant')}>
      {clients.map((c) => (
        <Button key={c.id} type="button" className="client" aria-pressed={value === c.id} onClick={() => onChange(c.id)}>
          <Brand app={c.id} name={c.name} />
          <span>{c.id === 'other' ? t('connect.other') : c.name}</span>
        </Button>
      ))}
    </div>
  )
}
