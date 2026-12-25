import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { send } from '../actions'
import { api } from '../api'
import { diff } from '../diff'
import { fileSize, dateTime, visible } from '../format'
import { t } from '../i18n'
import { canRun, RUNS } from '../skill'
import { Button } from '../ui/button'
import { ErrorState, Modal, Skeleton } from '../ui/kit'
import { ExtLink } from '../ui/link'
import { Scroll } from '../ui/scroll'

type FileInfo = { path: string; hash: string; size: number }
type Content = { description: string; body: string; source: string; files: FileInfo[] }
type Full = Content & { name: string; at: number; left_out: string[]; current: Content | null; hash?: string; sender?: string }
type Side = { text: string } | FileInfo
type Part = { path: string; state: 'new' | 'changed' | 'same' | 'gone'; size: number; next?: Side; old?: Side }
/** Opened without a click. The rest of a large skill opens on demand. */
const AT_ONCE = 200_000

function compare(d: Full): Part[] {
  const main = (c: Content) => `${c.description}\n\n${c.body}`
  const old = new Map(d.current?.files.map((f) => [f.path, f])), next = new Set(d.files.map((f) => f.path))
  const first = { path: 'SKILL.md', size: d.body.length, next: { text: main(d) }, ...(d.current ? { old: { text: main(d.current) }, state: main(d) === main(d.current) ? 'same' as const : 'changed' as const } : { state: 'new' as const }) }
  const parts: Part[] = [
    ...d.files.map((f): Part => ({ path: f.path, size: f.size, next: f, old: old.get(f.path), state: !old.has(f.path) ? 'new' : old.get(f.path)!.hash === f.hash ? 'same' : 'changed' })),
    ...[...old.values()].filter((f) => !next.has(f.path)).map((f): Part => ({ path: f.path, size: f.size, old: f, state: 'gone' })),
  ]
  const order = { changed: 0, new: 1, gone: 2, same: 3 }
  return [first, ...parts.sort((a, b) => order[a.state] - order[b.state] || Number(canRun(b.path)) - Number(canRun(a.path)))]
}

const read = async (s?: Side) => (!s ? '' : 'text' in s ? s.text : (await api<{ text: string }>(`/api/m/tools/skill-texts/${s.hash}`)).text)

function File({ part, start, onRead }: { part: Part; start: boolean; onRead: (path: string) => void }) {
  const [open, setOpen] = useState(start)
  const [texts, setTexts] = useState<[string, string] | null>(null)
  const [error, setError] = useState('')
  const p = useRef(part)
  const load = useCallback(() => Promise.all([read(p.current.old), read(p.current.next)]).then((x) => { setTexts(x); setError(''); onRead(p.current.path) }, (e) => setError(e.message)), [onRead])
  useEffect(() => { if (open) void load() }, [open, load])
  const lines = useMemo(() => {
    if (!texts) return []
    const [old, next] = texts
    return part.state === 'changed' ? diff(old, next) : (part.state === 'gone' ? old : next).split('\n').map((text) => ({ kind: 'same' as const, text }))
  }, [texts, part.state])
  return (
    <section aria-label={part.path}>
      <h3 className="status">
        {part.path}
        {part.state !== 'new' && <span className="chip">{t(`skills.state.${part.state}`)}</span>}
        {canRun(part.path) && <span className="chip">{t('skills.script')}</span>}
        <Button type="button" className="btn small" aria-expanded={open} aria-label={`${t(open ? 'skills.hide' : 'skills.show')}: ${part.path}`} onClick={() => setOpen(!open)}>{t(open ? 'skills.hide' : 'skills.show')} · {fileSize(part.size)}</Button>
      </h3>
      {open && (error ? <ErrorState message={error} retry={load} /> : !texts ? <Skeleton rows={2} /> : (
        <Scroll label={part.path} className="skilltext">
          <pre className="definition">{lines.map((l, i) => (l.kind === 'gap' ? <span key={i} className="m">{t('skills.gap', { count: l.count })}{'\n'}</span> : (
            <span key={i} className={l.kind === 'same' ? undefined : `only ${l.kind}`}>{part.state === 'changed' && <i>{{ same: ' ', new: '+', old: '−' }[l.kind]}</i>}{visible(l.text)}{'\n'}</span>
          )))}</pre>
        </Scroll>
      ))}
    </section>
  )
}

/**
 * Shows a skill that a computer sent, or an older version, against what the library holds.
 * It says which files were not opened, because a large skill is not loaded at once.
 */
export default function SkillReview({ name, version, left = 0, onNext, onClose }: { name: string; version?: number; left?: number; onNext: () => void; onClose: () => void }) {
  const [d, setD] = useState<Full | null>(null)
  const [error, setError] = useState('')
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set())
  const path = version ? `/api/m/tools/skill-versions/${version}` : `/api/m/tools/skill-imports/${name}`
  const take = useCallback((x: Full) => { setD(x); setSeen(new Set()); setError('') }, [])
  const load = () => api<Full>(path).then(take, (e) => setError(e.message))
  useEffect(() => {
    let current = true
    api<Full>(path).then((x) => current && take(x), (e) => current && setError(e.message))
    return () => { current = false }
  }, [path, take])
  const onRead = useCallback((p: string) => setSeen((s) => (s.has(p) ? s : new Set(s).add(p))), [])
  const approve = async () => {
    if (await send(`${path}/approve`, 'POST', { hash: d!.hash }, t('skills.approved', { name }))) onNext()
    // The computer may have sent another version meanwhile, and that one has to be read.
    else load()
  }
  const refuse = async () => { if (await send(path, 'DELETE', undefined, t('skills.refused', { name }))) onNext() }
  const restore = async () => { if (await send(`${path}/restore`, 'POST', undefined, t('skills.restored', { name }))) onNext() }
  const parts = useMemo(() => (d ? compare(d) : []), [d])
  const atOnce = useMemo(() => {
    let room = AT_ONCE
    return new Set(parts.filter((p) => {
      // Every file is a request of its own, so small ones count for a little more.
      const fits = p.state !== 'same' && p.state !== 'gone' && p.size + 4000 <= room
      if (fits) room -= p.size + 4000
      return fits
    }).map((p) => p.path))
  }, [parts])
  const unread = parts.filter((p) => p.state !== 'same' && p.state !== 'gone' && !seen.has(p.path)).length
  return (
    <Modal title={t(version ? 'skills.versionTitle' : 'skills.reviewTitle', { name })} onClose={onClose} className="wideform">
      {error ? <ErrorState message={error} retry={load} /> : !d ? <Skeleton rows={6} /> : (
        <>
          <p className="m">{version ? t('skills.keptAt', { date: dateTime(d.at) }) : t('skills.sentBy', { name: d.sender })}{d.source && <> · <ExtLink href={d.source}>{d.source.replace('https://github.com/', '')}</ExtLink></>}{left > 1 && ` · ${t('skills.left', { count: left })}`}</p>
          {!version && <p className="note">{t('skills.review')}</p>}
          {RUNS.test(`${d.description}\n${d.body}`) && <p className="note">{t('skills.runs')}</p>}
          {d.left_out.length > 0 && <p className="note">{t('skills.leftOut', { files: visible(d.left_out.slice(0, 20).join(', ')) + (d.left_out.length > 20 ? ', …' : '') })}</p>}
          {parts.map((p) => <File key={`${d.hash}${p.path}`} part={p} start={atOnce.has(p.path)} onRead={onRead} />)}
          {unread > 0 && <p className="note" role="status">{t('skills.unread', { count: unread })}</p>}
          <div className="row end">
            <Button type="button" className="btn" onClick={version ? onClose : onNext}>{t(left > 1 ? 'skills.later' : 'common.cancel')}</Button>
            {!version && <Button type="button" className="btn danger" onClick={refuse}>{t('skills.refuse')}</Button>}
            <Button type="button" className="primary" onClick={version ? restore : approve}>{t(version ? 'skills.restore' : 'skills.approve')}</Button>
          </div>
        </>
      )}
    </Modal>
  )
}
