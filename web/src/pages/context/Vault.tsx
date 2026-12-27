import { useMemo, useState } from 'react'
import { LIVING_BRAIN } from '../../context'
import type { PageProps } from '../../App'
import { t } from '../../i18n'
import { useLive } from '../../live'
import type { VaultNoteText, VaultView } from '../../types'
import { Button } from '../../ui/button'
import { Option } from '../../ui/checkbox'
import { SearchBox } from '../../ui/form'
import { Card, Empty, Load, Segmented, Sources } from '../../ui/kit'
import { ExtLink } from '../../ui/link'
import { around, graphOf, isSkill, type VaultMap } from '../../vaultMap'
import { Graph } from './Graph'

const PAGE = 100
const living = (slug: string) => `${LIVING_BRAIN}/n/${encodeURIComponent(slug)}`

function Notes({ map, open, onOpen }: { map: VaultMap; open: string; onOpen: (i: number) => void }) {
  const [query, setQuery] = useState('')
  const [folder, setFolder] = useState<number | null>(null)
  const [shown, setShown] = useState(PAGE)
  const folders = useMemo(() => {
    const count = new Array<number>(map.folders.length).fill(0)
    for (const n of map.notes) count[n[2]]++
    return map.folders.map((name, i) => ({ name, i, count: count[i] })).sort((a, b) => a.name.localeCompare(b.name))
  }, [map])
  const q = query.trim().toLowerCase()
  const notes = useMemo(() => map.notes.map((n, i) => ({ n, i })).filter(({ n }) => (q ? n[1].toLowerCase().includes(q) : n[2] === folder)).sort((a, b) => a.n[1].localeCompare(b.n[1])), [map, q, folder])
  const list = (
    <ul className="list sub">
      {notes.slice(0, shown).map(({ n, i }) => (
        <li key={n[0]}><Button type="button" className={`treerow ${n[0] === open ? 'on' : ''}`} aria-current={n[0] === open || undefined} onClick={() => onOpen(i)}>{n[1]}</Button></li>
      ))}
      {notes.length > shown && <li><Button type="button" className="btn small" onClick={() => setShown(shown + PAGE)}>{t('context.more')}</Button></li>}
    </ul>
  )
  return (
    <>
      <div className="pad"><SearchBox label={t('context.searchNotes')} placeholder={t('context.searchNotes')} value={query} onChange={(v) => { setQuery(v); setShown(PAGE) }} /></div>
      {q ? (notes.length ? list : <Empty>{t('context.noMatch')}</Empty>) : (
        <ul className="list tree">
          {folders.map((f) => (
            <li key={f.i}>
              <Button type="button" className="treerow folder" aria-expanded={folder === f.i} onClick={() => { setFolder(folder === f.i ? null : f.i); setShown(PAGE) }}>
                <span aria-hidden="true">{folder === f.i ? '▾' : '▸'}</span><span>{f.name || '/'}</span><span className="m">{f.count}</span>
              </Button>
              {folder === f.i && list}
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

function Note({ map, index, onOpen, onBack }: { map: VaultMap; index: number; onOpen: (i: number) => void; onBack: () => void }) {
  const [slug, title] = map.notes[index]
  const q = useLive<VaultNoteText>(`/api/m/context/note?slug=${encodeURIComponent(slug)}`)
  const near = useMemo(() => around(map, index), [map, index])
  const linked = near.nodes.filter((i) => i !== index)
  return (
    <Card title={title} actions={<div className="row"><Button type="button" className="btn small onlyphone" onClick={onBack}>{t('context.back')}</Button><ExtLink className="aslink btn small" href={living(slug)}>{t('context.openLiving')}</ExtLink></div>}>
      <Load q={q} rows={6}>
        {(note) => (
          <div className="pad">
            <p className="m"><code>{note.path}</code></p>
            {note.blocked ? <p className="note">{t('context.noteBlocked')}</p> : <pre className="notetext">{note.markdown}</pre>}
          </div>
        )}
      </Load>
      {!!linked.length && (
        <>
          <Graph map={map} nodes={near.nodes} links={near.links} current={index} onOpen={onOpen} label={t('context.localGraph', { title })} />
          <ul className="list">{linked.map((i) => <li key={i}><Button type="button" className="treerow" onClick={() => onOpen(i)}>{map.notes[i][1]}</Button></li>)}</ul>
        </>
      )}
    </Card>
  )
}

function Whole({ map, onOpen }: { map: VaultMap; onOpen: (i: number) => void }) {
  const [skills, setSkills] = useState(false)
  const [unlinked, setUnlinked] = useState(false)
  const g = useMemo(() => graphOf(map, { skills, unlinked }), [map, skills, unlinked])
  const hubs = useMemo(() => g.nodes.filter((i) => g.degree[i]).sort((a, b) => g.degree[b] - g.degree[a]).slice(0, 12), [g])
  return (
    <Card title={t('context.graph')} note={t('context.graphNote', { notes: g.nodes.length, links: g.links.length })}>
      <div className="pad row">
        {map.folders.some(isSkill) && <Option label={t('context.showSkills')} checked={skills} onChange={setSkills} />}
        <Option label={t('context.showUnlinked', { count: g.unlinked })} checked={unlinked} onChange={setUnlinked} />
      </div>
      {g.nodes.length ? <Graph map={map} nodes={g.nodes} links={g.links} onOpen={onOpen} label={t('context.graph')} /> : <Empty>{t('context.noLinks')}</Empty>}
      {!!hubs.length && <ul className="list">{hubs.map((i) => <li key={i}><Button type="button" className="treerow" onClick={() => onOpen(i)}>{map.notes[i][1]}</Button><span className="m">{t('context.linkCount', { count: g.degree[i] })}</span></li>)}</ul>}
    </Card>
  )
}

export default function Vault({ url, go }: PageProps) {
  const q = useLive<VaultView>('/api/m/context/vault')
  const query = new URLSearchParams(url.split('?')[1])
  const slug = query.get('n') ?? ''
  const graph = query.get('view') === 'graph' && !slug
  return (
    <Load q={q}>
      {({ available, map, sources }) => {
        if (!available) return <Card title={t('nav.ctxVault')} quiet><Empty>{t('context.vaultOff')}</Empty></Card>
        if (!map) return <><Sources sources={sources} now={Date.now()} /><Card title={t('nav.ctxVault')} quiet><Empty>{t('context.vaultNever')}</Empty></Card></>
        const index = map.notes.findIndex((n) => n[0] === slug)
        const open = (i: number) => go(`/context/vault?n=${encodeURIComponent(map.notes[i][0])}`)
        return (
          <>
            <Sources sources={sources} now={Date.now()} />
            {sources[0]?.state === 'stale' && <p className="banner">{t('context.vaultStale')}</p>}
            <Segmented label={t('context.view')} value={graph ? 'graph' : 'notes'} onChange={(v) => go(v === 'graph' ? '/context/vault?view=graph' : '/context/vault')} options={[['notes', t('context.notes')], ['graph', t('context.graph')]]} />
            {graph ? <Whole map={map} onOpen={open} /> : (
              <div className={`vaultgrid ${index >= 0 ? 'reading' : ''}`}>
                <Card title={t('context.notes')} note={t('context.noteCount', { count: map.notes.length })}><Notes map={map} open={slug} onOpen={open} /></Card>
                {index >= 0 ? <Note key={slug} map={map} index={index} onOpen={open} onBack={() => go('/context/vault')} /> : <Card title={t('context.reader')} quiet><Empty>{t(slug ? 'context.noteGone' : 'context.pickNote')}</Empty></Card>}
              </div>
            )}
          </>
        )
      }}
    </Load>
  )
}
