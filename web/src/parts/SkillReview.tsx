import { useEffect, useState } from 'react'
import { send } from '../actions'
import { api } from '../api'
import { visible } from '../format'
import { t } from '../i18n'
import { RUNS, type SkillFile } from '../skill'
import { Button } from '../ui/button'
import { ErrorState, Modal, Skeleton } from '../ui/kit'
import { ExtLink } from '../ui/link'
import { Scroll } from '../ui/scroll'

type Content = { description: string; body: string; files: SkillFile[] }
type Full = Content & { name: string; hash: string; sender: string; source: string; left_out: string[]; current: Content | null }
type State = 'new' | 'changed' | 'same' | 'gone'

/** Everything in one list, so that nothing is approved without having been on this page. */
function compare(d: Full) {
  const flat = (c: Content) => new Map([['SKILL.md', `${c.description}\n\n${c.body}`], ...c.files.map((f) => [f.path, f.text] as const)])
  const next = flat(d), old = d.current ? flat(d.current) : new Map<string, string>()
  return [
    ...[...next].map(([path, text]) => ({ path, text, old: old.get(path) ?? null, state: (!old.has(path) ? 'new' : old.get(path) === text ? 'same' : 'changed') as State })),
    ...[...old].filter(([path]) => !next.has(path)).map(([path, text]) => ({ path, text, old: null, state: 'gone' as State })),
  ]
}

/** Lines that the version in the library does not have are marked. */
function Text({ text, old, label }: { text: string; old: string | null; label: string }) {
  const had = old === null ? null : new Set(old.split('\n'))
  return (
    <Scroll label={label} className="skilltext">
      <pre className="definition">{visible(text).split('\n').map((l, i) => {
        const only = !!had && !had.has(text.split('\n')[i])
        return <span key={i} className={only ? 'only new' : undefined}>{had && <i>{only ? '+' : ' '}</i>}{l}{'\n'}</span>
      })}</pre>
    </Scroll>
  )
}

/** Shows a skill that a computer sent, with every file, and takes the owner's answer. */
export default function SkillReview({ name, left, onNext, onClose }: { name: string; left: number; onNext: () => void; onClose: () => void }) {
  const [d, setD] = useState<Full | null>(null)
  const [error, setError] = useState('')
  const path = `/api/m/tools/skill-imports/${name}`
  const load = () => api<Full>(path).then((x) => { setD(x); setError('') }, (e) => setError(e.message))
  useEffect(() => {
    let current = true
    api<Full>(path).then((x) => current && setD(x), (e) => current && setError(e.message))
    return () => { current = false }
  }, [path])
  const approve = async () => {
    if (await send(`${path}/approve`, 'POST', { hash: d!.hash }, t('skills.approved', { name }))) onNext()
    // The computer may have sent another version meanwhile, and that one has to be read.
    else load()
  }
  const refuse = async () => { if (await send(path, 'DELETE', undefined, t('skills.refused', { name }))) onNext() }
  const parts = d ? compare(d) : []
  return (
    <Modal title={t('skills.reviewTitle', { name })} onClose={onClose} className="wideform">
      {error ? <ErrorState message={error} retry={load} /> : !d ? <Skeleton rows={6} /> : (
        <>
          <p className="m">{t('skills.sentBy', { name: d.sender })}{d.source && <> · <ExtLink href={d.source}>{d.source.replace('https://github.com/', '')}</ExtLink></>}{left > 1 && ` · ${t('skills.left', { count: left })}`}</p>
          <p className="note">{t('skills.review')}</p>
          {RUNS.test(`${d.description}\n${d.body}`) && <p className="note">{t('skills.runs')}</p>}
          {d.left_out.length > 0 && <p className="note">{t('skills.leftOut', { files: visible(d.left_out.join(', ')) })}</p>}
          {parts.map((p) => (
            <section key={p.path} aria-label={p.path}>
              <h3 className="status">{p.path} {d.current && <span className="chip">{t(`skills.state.${p.state}`)}</span>}</h3>
              <Text text={p.text} old={p.state === 'changed' ? p.old : null} label={p.path} />
            </section>
          ))}
          <div className="row end">
            <Button type="button" className="btn" onClick={onNext}>{t(left > 1 ? 'skills.later' : 'common.cancel')}</Button>
            <Button type="button" className="btn danger" onClick={refuse}>{t('skills.refuse')}</Button>
            <Button type="button" className="primary" onClick={approve}>{t('skills.approve')}</Button>
          </div>
        </>
      )}
    </Modal>
  )
}
