import { lazy, Suspense, useEffect, useState } from 'react'
import { api } from '../api'
import { t } from '../i18n'
import type { Tool, ToolDefinition } from '../types'
import { Button } from '../ui/button'
import { ErrorState, Skeleton } from '../ui/kit'
import { SidePanel } from '../ui/sheet'
import { example } from '../view'

const ViewForm = lazy(() => import('./ViewForm'))

type Policy = Tool['policy']
const lines = (d: ToolDefinition) => JSON.stringify(d, null, 2).split('\n')

/** Lines that only one side has are marked, so a changed sentence stands out. */
function Definition({ of, other, mark }: { of: ToolDefinition; other: ToolDefinition | null; mark: string }) {
  const theirs = new Set(other ? lines(other).map((l) => l.replace(/,$/, '')) : [])
  return (
    <pre className="definition">
      {lines(of).map((l, i) => {
        const only = other !== null && !theirs.has(l.replace(/,$/, ''))
        return <span key={i} className={only ? `only ${mark === '+' ? 'new' : 'old'}` : undefined}>{other && <i>{only ? mark : ' '}</i>}{l}{'\n'}</span>
      })}
    </pre>
  )
}

/** Everything the server says about one tool, and the rule for it. */
export default function ToolDetail({ tool, onClose, onRule }: { tool: Tool; onClose: () => void; onRule: (policy: Policy, dangerous?: boolean) => void }) {
  const [d, setD] = useState<{ hash: string; definition: ToolDefinition; approved: ToolDefinition | null } | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    let current = true
    api<NonNullable<typeof d>>(`/api/m/tools/connections/${tool.connection}/tools/${encodeURIComponent(tool.name)}`).then((x) => { if (current) { setD(x); setError('') } }, (e) => current && setError(e.message))
    return () => { current = false }
  }, [tool.connection, tool.name, tool.hash, tool.state])
  // Rules are only offered for the version on screen.
  const ready = d?.hash === tool.hash && tool.state !== 'gone'
  return (
    <SidePanel title={tool.name} onClose={onClose}>
      <p>{t(`tools.verdictNote.${tool.forbidden ? 'forbidden' : tool.state === 'gone' ? 'gone' : tool.verdict}`)}</p>
      {tool.rule && !tool.forbidden && tool.state !== 'gone' && <p className="m">{t('tools.byPattern', { pattern: tool.rule })}</p>}
      {tool.read_only && <p className="m">{t('tools.hintNote')}</p>}
      {!tool.forbidden && (
        <div className="row">
          {(['allow', 'ask', 'block'] as const).map((p) => <Button key={p} type="button" className={tool.state === 'ok' && tool.policy === p ? 'primary' : 'btn'} aria-pressed={tool.state === 'ok' && tool.policy === p} disabled={!ready} onClick={() => onRule(p)}>{t(`tools.policy.${p}`)}</Button>)}
        </div>
      )}
      {!tool.forbidden && (
        <div className="row">
          <Button type="button" className="btn small" aria-pressed={tool.dangerous} disabled={!ready} onClick={() => onRule(tool.policy === 'block' || (tool.state === 'ok' && tool.dangerous) ? tool.policy : 'ask', !tool.dangerous)}>{tool.dangerous ? t('tools.notDangerous') : t('tools.markDangerous')}</Button>
          <span className="m">{t('tools.dangerousNote')}</span>
        </div>
      )}
      {tool.read_only && tool.verdict === 'allow' && (
        <div className="row">
          <Button type="button" className="btn small" disabled={!ready} onClick={() => setSaving(true)}>{t('views.save')}</Button>
          <span className="m">{t('views.saveNote')}</span>
        </div>
      )}
      {saving && d && <Suspense fallback={null}><ViewForm connection={tool.connection} tool={tool.name} start={{ name: tool.name, args: example(d.definition.inputSchema), every: 3600 }} onClose={() => setSaving(false)} /></Suspense>}
      {error ? <ErrorState message={error} /> : !d ? <Skeleton /> : (
        <>
          {d.approved && <><h3>{t('tools.before')}</h3><Definition of={d.approved} other={d.definition} mark="−" /></>}
          <h3>{d.approved ? t('tools.after') : t('tools.definition')}</h3>
          <Definition of={d.definition} other={d.approved} mark="+" />
        </>
      )}
    </SidePanel>
  )
}
