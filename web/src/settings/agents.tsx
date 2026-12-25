import { useState } from 'react'
import { send } from '../actions'
import { age, dateTime } from '../format'
import { t } from '../i18n'
import { useLive } from '../live'
import type { Agent } from '../types'
import { Button } from '../ui/button'
import { Card, Confirm, Load } from '../ui/kit'

export function Tokens() {
  const q = useLive<Agent[]>('/api/account/agents')
  const [revoke, setRevoke] = useState<Agent | null>(null)
  const now = Date.now()
  return (
    <Card quiet title={t('settings.agents')}>
      <Load q={q}>
        {(list) => (
          <ul className="list">
            {!list.length && <li><p className="m">{t('settings.noAgents')}</p></li>}
            {list.map((a) => (
              <li key={a.id}>
                <div><strong>{a.label}</strong><p className="m">{t('settings.created', { date: dateTime(a.created_at) })} · {t('settings.sends', { scopes: a.scopes.replaceAll(',', ', ') })} · {a.used_at ? t('settings.lastPush', { age: age(a.used_at, now) }) : t('settings.neverUsed')}</p></div>
                <Button type="button" className="btn small danger" onClick={() => setRevoke(a)}>{t('settings.revokeAgent')}</Button>
              </li>
            ))}
          </ul>
        )}
      </Load>
      {revoke && <Confirm title={t('settings.revokeAgentTitle', { name: revoke.label })} text={t('settings.revokeAgentText')} action={t('settings.revokeAgentAction')} onClose={() => setRevoke(null)} onYes={() => send(`/api/account/agents/${revoke.id}`, 'DELETE', undefined, t('settings.agentRevoked'))} />}
    </Card>
  )
}
