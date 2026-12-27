import { useState, type FormEvent } from 'react'
import { send } from '../../actions'
import { kinds, lineAge, MAX_TEXT, nearDuplicates, search, STILL_TRUE_AFTER, type Entry, type Kind } from '../../context'
import { t } from '../../i18n'
import type { ContextData } from '../../types'
import { Button } from '../../ui/button'
import { SearchBox, TextArea, TextField } from '../../ui/form'
import { Card, Confirm, Empty, Modal } from '../../ui/kit'
import { Picker } from '../../ui/picker'

const PAGE = 30
type Line = ContextData['memories'][number]
const change = (m: Line, op: 'keep' | 'archive') => send(`/api/m/context/memories/${m.id}/${op}`, 'POST', { kind: m.kind }, t(op === 'keep' ? 'context.kept' : 'context.archived'))

function Add({ onClose }: { onClose: () => void }) {
  const [kind, setKind] = useState<Kind>('preference')
  const [project, setProject] = useState('')
  const [text, setText] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (await send('/api/m/context/memories', 'POST', { kind, text, project }, t('context.wrote'))) onClose()
  }
  return (
    <Modal title={t('context.addTitle')} onClose={onClose}>
      <form onSubmit={submit}>
        <Picker label={t('context.kindLabel')} value={kind} onChange={setKind} options={kinds.map((k) => [k, t(`context.kind.${k}`)] as [Kind, string])} />
        {kind === 'project' && <TextField label={t('context.kind.project')} value={project} onChange={setProject} required />}
        <TextArea label={t('context.editText')} placeholder={t('context.editHint')} value={text} onChange={(v) => setText(v.replace(/[\r\n]+/g, ' ').slice(0, MAX_TEXT))} autoFocus rows={3} />
        <div className="row end"><Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" className="primary" disabled={text.trim().length < 3}>{t('context.add')}</Button></div>
      </form>
    </Modal>
  )
}

export default function Memory({ data }: { data: ContextData }) {
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState('')
  const [project, setProject] = useState('')
  const [shown, setShown] = useState(PAGE)
  const [adding, setAdding] = useState(false)
  const [archiving, setArchiving] = useState<Line | null>(null)
  const all = data.memories.map((m) => ({ ...m, project: m.project ?? '', meta: m.from ?? '' }) satisfies Entry & Line)
  const projects = [...new Set(all.map((m) => m.project).filter(Boolean))]
  const similar = nearDuplicates(all)
  const today = new Date().toLocaleDateString('en-CA')
  const hits = search(all.filter((m) => (!kind || m.kind === kind) && (!project || m.project === project)), query, all.length) as typeof all
  const writable = data.write === 'ready'
  return (
    <Card title={t('context.memories')} note={t('context.memoriesNote', { count: all.length })} actions={writable ? <Button type="button" className="primary" onClick={() => setAdding(true)}>{t('context.addTitle')}</Button> : undefined}>
      {!all.length ? <Empty>{t('context.noMemories')}</Empty> : (
        <>
          <div className="pad filterrow">
            <SearchBox label={t('context.search')} placeholder={t('context.searchHint')} value={query} onChange={(v) => { setQuery(v); setShown(PAGE) }} />
            <Picker label={t('context.kindLabel')} value={kind} onChange={(v) => { setKind(v); setShown(PAGE) }} options={[['', t('context.allKinds')], ...kinds.filter((k) => k !== 'profile').map((k) => [k, t(`context.kind.${k}`)] as [string, string])]} />
            {!!projects.length && <Picker label={t('context.kind.project')} value={project} onChange={(v) => { setProject(v); setShown(PAGE) }} options={[['', t('context.allProjects')], ...projects.map((p) => [p, p] as [string, string])]} />}
          </div>
          <ul className="list">
            {hits.slice(0, shown).map((m) => {
              const days = lineAge(m.meta, today)
              const old = days !== null && days > STILL_TRUE_AFTER
              const twin = similar.get(`${m.kind}:${m.id}`)
              return (
                <li key={`${m.kind}:${m.id}`}>
                  <div>
                    <p>{m.text}</p>
                    <p className="m">{t(`context.kind.${m.kind}`)}{m.project && ` · ${m.project}`}{m.meta && ` · ${m.meta}`}{m.pinned && ` · ${t('context.pinned')}`}</p>
                    {old && <p className="m">{t('context.stillTrue', { count: days })}</p>}
                    {twin && <p className="m">{t('context.similar', { text: twin })}</p>}
                  </div>
                  {writable && (
                    <div className="row end">
                      {old && <Button type="button" className="btn small" onClick={() => change(m, 'keep')}>{t('context.keep')}</Button>}
                      <Button type="button" className="btn small" aria-label={`${t('context.archive')}: ${m.text}`} onClick={() => setArchiving(m)}>{t('context.archive')}</Button>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
          {!hits.length && <Empty>{t('context.noMatch')}</Empty>}
          {hits.length > shown && <div className="pad"><Button type="button" className="btn" onClick={() => setShown(shown + PAGE)}>{t('context.more')}</Button></div>}
        </>
      )}
      {adding && <Add onClose={() => setAdding(false)} />}
      {archiving && <Confirm safe title={t('context.archive')} text={t('context.archiveText', { text: archiving.text })} action={t('context.archive')} onClose={() => setArchiving(null)} onYes={() => change(archiving, 'archive')} />}
    </Card>
  )
}
