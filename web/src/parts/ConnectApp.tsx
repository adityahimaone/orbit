// Connects an app on a computer that runs Orbit Link. No token: the computer signs for it, so
// there is nothing to copy. It counts only once a real call from that computer has worked.
import { useState } from 'react'
import { APP_LINK_VERSION, appPresets, presetOf } from '../appPresets'
import { act } from '../actions'
import { api } from '../api'
import { t, tx } from '../i18n'
import type { Tools } from '../types'
import { Button } from '../ui/button'
import { Icon } from '../ui/icons'
import { Modal, Status } from '../ui/kit'
import { NavLink } from '../ui/link'
import { Picker } from '../ui/picker'

export type Proof = { ok: boolean; code?: string; tool: string; ms?: number; count?: number }

/** The one line that runs the proof by hand, and shows what an app has to run. */
const command = (app: string, tool: string) => `orbit-link call --app ${app} ${tool}`

export function ProofLine({ proof, app }: { proof: Proof; app: string }) {
  return (
    <div role="status">
      <Status s={proof.ok ? 'ok' : proof.code === 'machine_offline' ? 'warn' : 'danger'} label={proof.ok ? t('pair.proven') : tx(`pair.failed.${proof.code}`, t('pair.failed.failed'))} />
      {proof.ok && <p className="m">{t('pair.proof', { tool: proof.tool, ms: proof.ms ?? 0 })}{proof.count === undefined ? '' : ` · ${t('pair.found', { count: proof.count })}`}</p>}
      <p className="m pairrun">{t('pair.run')} <code>{command(app, proof.tool)}</code></p>
    </div>
  )
}

export default function ConnectApp({ data, onClose, go }: { data: Tools; onClose: () => void; go: (to: string) => void }) {
  const computers = data.machines.filter((m) => m.enabled)
  const [machine, setMachine] = useState(computers.find((m) => m.online)?.id ?? computers[0]?.id ?? '')
  const [app, setApp] = useState(appPresets[0].id)
  const [proof, setProof] = useState<Proof | null>(null)
  const [busy, setBusy] = useState(false)
  const chosen = computers.find((m) => m.id === machine)
  const old = !!chosen && !(Number(chosen.version) >= APP_LINK_VERSION)
  const orbit = data.connections.find((c) => c.url === 'orbit://self' && c.enabled)
  const tools = orbit ? presetOf(app)!.tools.map((name) => ({ name, tool: data.tools.find((x) => x.connection === orbit.id && x.name === name) })) : []
  const rule = (x: Tools['tools'][number] | undefined) => (!x ? 'missing' : x.verdict === 'block' || x.verdict === 'review' ? 'blocked' : x.state === 'new' && x.read_only && !x.rule ? 'willAllow' : x.verdict === 'allow' ? 'runs' : 'asks')

  const connect = async () => {
    setBusy(true)
    await act(async () => setProof((await api<{ probe: Proof }>('/api/m/tools/apps', 'POST', { machine, app })).probe), () => t('pair.saved'))
    setBusy(false)
  }

  return (
    <Modal title={t('pair.title')} onClose={onClose}>
      <p className="m">{t('pair.lead')}</p>
      {!computers.length ? <p className="note">{t('pair.noComputer')} <NavLink to="/tools/computers" go={go}>{t('mcp.tabs.computers')}</NavLink></p>
        : !orbit ? <p className="note">{t('pair.noOrbit')} <NavLink to="/tools/add" go={go}>{t('mcp.addApp')}</NavLink></p>
        : (
          <>
            <Picker label={t('pair.computer')} value={machine} onChange={(v) => { setMachine(v); setProof(null) }} options={computers.map((m) => [m.id, m.online ? m.name : t('pair.away', { name: m.name })] as const)} />
            <Picker label={t('pair.app')} value={app} onChange={(v) => { setApp(v); setProof(null) }} options={appPresets.map((p) => [p.id, p.name] as const)} />
            <div role="group" aria-label={t('pair.gets')}>
              <p>{t('pair.gets')}</p>
              <ul className="pairtools">
                {tools.map(({ name, tool }) => <li key={name}><code>{name}</code><span className="m">{t(`pair.rule.${rule(tool)}`)}</span></li>)}
              </ul>
              {tools.some((x) => rule(x.tool) === 'willAllow') && <p className="m">{t('pair.allowNote')}</p>}
            </div>
            {old && <p className="note">{t('pair.old', { name: chosen!.name, version: APP_LINK_VERSION })}</p>}
            {proof && <ProofLine proof={proof} app={app} />}
          </>
        )}
      <div className="row end">
        <Button type="button" className="btn" onClick={onClose}>{t(proof ? 'agents.done' : 'common.cancel')}</Button>
        {!!computers.length && orbit && !proof?.ok && <Button type="button" className="primary" disabled={busy || old} onClick={connect}><Icon name="plug" size={15} />{t(busy ? 'pair.connecting' : proof ? 'pair.again' : 'pair.connect')}</Button>}
      </div>
    </Modal>
  )
}
