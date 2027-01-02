// Commands that point a coding tool at the gateway, with the chosen model already in them.
import { useState } from 'react'
import type { GatewaySnapshot } from '../../gateway'
import { gatewayBase } from '../../gatewayBase'
import { t } from '../../i18n'
import { Brand } from '../../ui/brand'
import { Card, Segmented } from '../../ui/kit'
import { Picker } from '../../ui/picker'
import { Copy } from '../Copy'

type Tool = 'claude' | 'codex' | 'opencode' | 'curl'
/** Names and commands are not words, so they are the same in every language. */
const tools: { id: Tool; brand?: string; name: string; command: (url: string, model: string) => string }[] = [
  { id: 'claude', brand: 'claude-code', name: 'Claude Code', command: (url) => `ORBIT_GATEWAY_KEY=ogw_... orbit-gateway connect claude -url ${url}` },
  { id: 'codex', brand: 'codex', name: 'Codex', command: (url, model) => `orbit-gateway connect codex -url ${url} -model ${model}` },
  { id: 'opencode', brand: 'opencode', name: 'OpenCode', command: (url, model) => `orbit-gateway connect opencode -url ${url} -model ${model}` },
  { id: 'curl', name: 'curl', command: (url, model) => `curl ${url}/v1/chat/completions \\
  -H "Authorization: Bearer $ORBIT_GATEWAY_KEY" \\
  -H "CF-Access-Client-Id: $CF_ACCESS_CLIENT_ID" \\
  -H "CF-Access-Client-Secret: $CF_ACCESS_CLIENT_SECRET" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"${model}","messages":[{"role":"user","content":"ping"}]}'` },
]

export default function Tools({ snapshot }: { snapshot: GatewaySnapshot }) {
  const [id, setId] = useState<Tool>('claude')
  const [model, setModel] = useState(snapshot.combos[0]?.name ?? '')
  const tool = tools.find((x) => x.id === id)!
  const models = [...snapshot.combos.map((c) => c.name), ...snapshot.providers.filter((p) => !p.disabled).flatMap((p) => p.models.map((m) => `${p.name}/${m.name}`))]
  return (
    <Card title={tool.name} note={t(`gateway.cli.${id}`)} actions={tool.brand ? <Brand app={tool.brand} name={tool.name} /> : undefined}>
      <div className="pad linksetup">
        <div className="gwbar">
          <Segmented label={t('gateway.cli.tool')} value={id} onChange={setId} options={tools.map((x) => [x.id, x.name] as const)} />
          {id !== 'claude' && models.length > 0 && <Picker label={t('gateway.cli.model')} hideLabel value={model} options={models.map((m) => [m, m] as const)} onChange={setModel} />}
        </div>
        <Copy label={t('gateway.edit.run')} text={tool.command(gatewayBase(), model || 'MODEL')} />
        <p className="m">{t('gateway.cli.note')}</p>
      </div>
    </Card>
  )
}
