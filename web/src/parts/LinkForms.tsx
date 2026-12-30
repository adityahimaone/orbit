// The parts of link.json as forms. Every change writes a whole new file object, so the JSON
// view and the forms always show the same thing. Settings this build does not know are kept.
import { useState, type ReactNode } from 'react'
import { t } from '../i18n'
import type { LinkFile, LinkPower, LinkProbe, LinkServer, LinkTerminal, LinkWorkspace } from '../linkConfig'
import { Button } from '../ui/button'
import { Check } from '../ui/checkbox'
import { TextArea, TextField } from '../ui/form'
import { Icon } from '../ui/icons'
import { Card } from '../ui/kit'
import { Picker } from '../ui/picker'

const HARNESSES = ['claude', 'agy', 'cmd', 'dsh']
const PERMISSIONS = ['plan', 'default', 'accept-edits', 'full'] as const
const plain = { autoComplete: 'off', spellCheck: false, autoCapitalize: 'none' } as const

const Lines = ({ label, value, onChange, rows = 2 }: { label: string; value?: string[]; onChange: (v: string[]) => void; rows?: number }) =>
  <TextArea label={label} placeholder={t('link.hint')} value={(value ?? []).join('\n')} onChange={(v) => onChange(v ? v.split('\n') : [])} rows={rows} />

/** A half-typed number or line stays on screen while the file only gets what is complete. */
function NumberField({ label, value, onChange }: { label: string; value?: number; onChange: (v: number | undefined) => void }) {
  const [text, setText] = useState(value === undefined ? '' : String(value))
  return <TextField label={label} inputMode="decimal" value={text} onChange={(v) => { setText(v); const n = Number(v.replace(',', '.')); if (!v.trim()) onChange(undefined); else if (Number.isFinite(n)) onChange(n) }} {...plain} />
}

function Settings({ value, onChange }: { value?: Record<string, string>; onChange: (v: Record<string, string>) => void }) {
  const [text, setText] = useState(Object.entries(value ?? {}).map(([k, v]) => `${k}=${v}`).join('\n'))
  const change = (v: string) => {
    setText(v)
    onChange(Object.fromEntries(v.split('\n').filter((l) => l.indexOf('=') > 0).map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1)])))
  }
  return <TextArea label={t('link.env')} placeholder={t('link.hint')} value={text} onChange={change} rows={2} />
}

/** A list with a form per entry. The key is the place in the list, since names are typed here. */
function Entries<T extends object>({ title, note, empty, items, blank, name, onChange, children, extra }: {
  title: string; note: string; empty: string; items: T[]; blank: T; name: (v: T) => string; onChange: (v: T[]) => void; children: (v: T, set: (change: Partial<T>) => void) => ReactNode; extra?: ReactNode
}) {
  // Forms below a removed one keep their own text otherwise.
  const [round, setRound] = useState(0)
  return (
    <Card title={title} note={note} actions={<Button type="button" className="btn small" aria-label={`${t('link.add')}: ${title}`} onClick={() => onChange([...items, blank])}><Icon name="plus" size={15} />{t('link.add')}</Button>}>
      {items.length ? (
        <ul className="list linkentries">
          {items.map((v, i) => (
            <li key={`${round}/${i}`}>
              <div className="machinehead">
                <strong>{name(v) || t('link.added')}</strong>
                <Button type="button" className="btn small danger" aria-label={t('link.removeNamed', { name: name(v) || t('link.added') })} onClick={() => { setRound(round + 1); onChange(items.filter((_, k) => k !== i)) }}>{t('link.remove')}</Button>
              </div>
              <div className="formgrid">{children(v, (change) => onChange(items.map((x, k) => (k === i ? { ...x, ...change } : x))))}</div>
            </li>
          ))}
        </ul>
      ) : <p className="m pad">{empty}</p>}
      {items.length > 0 && extra}
    </Card>
  )
}

type Kind = 'command' | 'url' | 'socket'
const kindOf = (s: LinkServer): Kind => (s.command ? 'command' : s.socket !== undefined ? 'socket' : 'url')

function toKind(s: LinkServer, kind: Kind): Partial<LinkServer> {
  const none = { command: undefined, env: undefined, secrets: undefined, url: undefined, socket: undefined, path: undefined }
  return kind === 'command' ? { ...none, bearer: undefined, command: s.command ?? [] } : kind === 'url' ? { ...none, url: s.url ?? '' } : { ...none, socket: s.socket ?? '' }
}

function ServerFields({ s, set }: { s: LinkServer; set: (c: Partial<LinkServer>) => void }) {
  const kind = kindOf(s)
  return (
    <>
      <TextField label={t('link.id')} value={s.name ?? ''} onChange={(name) => set({ name })} {...plain} />
      <Picker label={t('link.kind')} value={kind} onChange={(k) => set(toKind(s, k))} options={(['command', 'url', 'socket'] as const).map((k) => [k, t(`link.kinds.${k}`)] as const)} />
      {kind === 'command' && (
        <>
          <Lines label={t('link.command')} value={s.command} onChange={(command) => set({ command })} rows={3} />
          <Lines label={t('link.tools')} value={s.tools} onChange={(tools) => set({ tools })} rows={3} />
          <Lines label={t('link.secrets')} value={s.secrets} onChange={(secrets) => set({ secrets })} />
          <Settings value={s.env} onChange={(env) => set({ env })} />
        </>
      )}
      {kind !== 'command' && (
        <>
          {kind === 'url' ? <div className="wide"><TextField label={t('link.url')} value={s.url ?? ''} onChange={(url) => set({ url })} {...plain} /></div> : (
            <>
              <TextField label={t('link.socket')} value={s.socket ?? ''} onChange={(socket) => set({ socket })} {...plain} />
              <TextField label={t('link.socketPath')} value={s.path ?? ''} onChange={(path) => set({ path })} {...plain} />
            </>
          )}
          <Lines label={t('link.tools')} value={s.tools} onChange={(tools) => set({ tools })} />
          <TextField label={t('link.bearer')} value={s.bearer ?? ''} onChange={(bearer) => set({ bearer })} {...plain} />
        </>
      )}
    </>
  )
}

function FolderFields({ w, set }: { w: LinkWorkspace; set: (c: Partial<LinkWorkspace>) => void }) {
  const permission = (PERMISSIONS as readonly string[]).includes(w.permission ?? '') ? w.permission as typeof PERMISSIONS[number] : 'default'
  return (
    <>
      <TextField label={t('link.id')} value={w.id ?? ''} onChange={(id) => set({ id })} {...plain} />
      <Picker label={t('link.permission')} value={permission} onChange={(v) => set({ permission: v })} options={PERMISSIONS.map((p) => [p, t(`link.permissions.${p}`)] as const)} />
      <div className="wide"><TextField label={t('link.path')} value={w.path ?? ''} onChange={(path) => set({ path })} {...plain} /></div>
      <div className="wide row"><Check label={t('link.push')} checked={!!w.push} onChange={(push) => set({ push: push || undefined })} /><span>{t('link.push')}</span></div>
      <div className="wide row"><Check label={t('link.merge')} checked={!!w.merge} onChange={(merge) => set({ merge: merge || undefined })} /><span>{t('link.merge')}</span></div>
      <div className="wide row"><Check label={t('link.ask')} checked={!!w.ask} onChange={(ask) => set({ ask: ask || undefined })} /><span>{t('link.ask')}</span></div>
      <div className="wide row"><Check label={t('link.herdr')} checked={!!w.herdr} onChange={(herdr) => set({ herdr: herdr || undefined })} /><span>{t('link.herdr')}</span></div>
      <div className="wide"><Lines label={t('link.checks')} value={w.checks} onChange={(checks) => set({ checks })} /></div>
      <div className="wide row" role="group" aria-label={t('link.harness')}>
        {HARNESSES.map((h) => (
          <span key={h} className="row">
            <Check label={h} checked={!!w.harness?.includes(h)} onChange={(on) => set({ harness: HARNESSES.filter((x) => (x === h ? on : w.harness?.includes(x))) })} />
            <span>{h}</span>
          </span>
        ))}
      </div>
    </>
  )
}

const POWER = ['on', 'shutdown', 'cut', 'live', 'energy'] as const

export function LinkForms({ file, onChange }: { file: LinkFile; onChange: (f: LinkFile) => void }) {
  const runs = file.runs
  return (
    <>
      <Entries<LinkWorkspace>
        title={t('link.runs')} note={t('link.runsNote')} empty={t('link.runsEmpty')} items={runs?.workspaces ?? []} name={(w) => w.id}
        blank={{ id: '', path: '', harness: ['claude'], permission: 'default' }} onChange={(workspaces) => onChange({ ...file, runs: { ...runs, workspaces } })}
        extra={runs && (
          <div className="pad formgrid">
            <NumberField label={t('link.parallel')} value={runs.parallel} onChange={(parallel) => onChange({ ...file, runs: { ...runs, parallel } })} />
            <NumberField label={t('link.minutes')} value={runs.minutes} onChange={(minutes) => onChange({ ...file, runs: { ...runs, minutes } })} />
          </div>
        )}
      >
        {(w, set) => <FolderFields w={w} set={set} />}
      </Entries>
      <Entries<LinkServer>
        title={t('link.servers')} note={t('link.serversNote')} empty={t('link.serversEmpty')} items={file.servers ?? []} name={(s) => s.name}
        blank={{ name: '', command: [], tools: [] }} onChange={(servers) => onChange({ ...file, servers })}
      >
        {(s, set) => <ServerFields s={s} set={set} />}
      </Entries>
      <Entries<LinkTerminal>
        title={t('link.terminals')} note={t('link.terminalsNote')} empty={t('link.terminalsEmpty')} items={file.terminals ?? []} name={(v) => v.id}
        blank={{ id: '', device: '', ssh: '' }} onChange={(terminals) => onChange({ ...file, terminals })}
      >
        {(v, set) => (
          <>
            <TextField label={t('link.id')} value={v.id ?? ''} onChange={(id) => set({ id })} {...plain} />
            <TextField label={t('link.device')} value={v.device ?? ''} onChange={(device) => set({ device })} {...plain} />
            <TextField label={t('link.ssh')} value={v.ssh ?? ''} onChange={(ssh) => set({ ssh })} {...plain} />
          </>
        )}
      </Entries>
      <Entries<LinkPower>
        title={t('link.power')} note={t('link.powerNote')} empty={t('link.powerEmpty')} items={file.power ?? []} name={(p) => p.id}
        blank={{ id: '', device: '', on: [] }} onChange={(power) => onChange({ ...file, power })}
      >
        {(p, set) => (
          <>
            <TextField label={t('link.id')} value={p.id ?? ''} onChange={(id) => set({ id })} {...plain} />
            <TextField label={t('link.device')} value={p.device ?? ''} onChange={(device) => set({ device })} {...plain} />
            {POWER.map((k) => <Lines key={k} label={t(`link.${k}`)} value={p[k]} onChange={(v) => set({ [k]: v })} />)}
            <NumberField label={t('link.tariff')} value={p.tariff} onChange={(tariff) => set({ tariff })} />
          </>
        )}
      </Entries>
      <Entries<LinkProbe>
        title={t('link.probes')} note={t('link.probesNote')} empty={t('link.probesEmpty')} items={file.probes ?? []} name={(p) => p.device}
        blank={{ device: '', ssh: '' }} onChange={(probes) => onChange({ ...file, probes })}
      >
        {(p, set) => (
          <>
            <TextField label={t('link.device')} value={p.device ?? ''} onChange={(device) => set({ device })} {...plain} />
            <TextField label={t('link.ssh')} value={p.ssh ?? ''} onChange={(ssh) => set({ ssh })} {...plain} />
          </>
        )}
      </Entries>
      <Card title={t('link.other')}>
        <div className="pad row">
          <Check label={t('link.metrics')} checked={file.metrics !== false} onChange={(on) => { const { metrics: _, ...rest } = file; onChange(on ? rest : { ...rest, metrics: false }) }} />
          <span>{t('link.metrics')}</span>
        </div>
      </Card>
    </>
  )
}
