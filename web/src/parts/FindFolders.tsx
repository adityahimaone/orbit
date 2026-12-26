// Git folders that a computer found, to tick instead of typing each path. Ticking only fills
// the editor: the file still has to be reviewed and signed.
import { useState, type FormEvent } from 'react'
import { toast } from '../actions'
import { api } from '../api'
import { t } from '../i18n'
import { addFolders, type LinkFile, type LinkFound, MAX_FOLDERS } from '../linkConfig'
import { Button } from '../ui/button'
import { Option } from '../ui/checkbox'
import { TextField } from '../ui/form'
import { Card } from '../ui/kit'

export default function FindFolders({ file, base, visit, onAdd, onFail }: { file: LinkFile; base: string; visit: string; onAdd: (f: LinkFile) => void; onFail: (e: unknown) => void }) {
  const [root, setRoot] = useState('~/Development')
  const [found, setFound] = useState<LinkFound | null>(null)
  const [ticked, setTicked] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const listed = new Set((file.runs?.workspaces ?? []).map((w) => w.path))
  const fresh = found?.paths.filter((p) => !listed.has(p)) ?? []
  const chosen = fresh.filter((p) => ticked.includes(p))
  const over = (file.runs?.workspaces.length ?? 0) + chosen.length > MAX_FOLDERS

  const search = async (e: FormEvent) => {
    e.preventDefault()
    if (busy || !root.trim()) return
    setBusy(true)
    try {
      setFound(await api<LinkFound>(`${base}/find`, 'POST', { visit, root: root.trim() }))
      setTicked([])
    } catch (err) {
      setFound(null)
      onFail(err)
    }
    setBusy(false)
  }

  return (
    <Card title={t('link.find.title')} note={t('link.find.note')}>
      <div className="pad">
        <form className="findbar" onSubmit={search}>
          <div><TextField label={t('link.find.root')} value={root} onChange={setRoot} autoComplete="off" spellCheck={false} autoCapitalize="none" /></div>
          <Button type="submit" className="btn" disabled={busy || !root.trim()}>{t(busy ? 'link.find.busy' : 'link.find.go')}</Button>
        </form>
        <div role="status">
          {found && !fresh.length && <p className="m">{t('link.find.none')}</p>}
          {!!found?.hidden && <p className="m">{t('link.find.hidden', { count: found.hidden })}</p>}
          {found?.more && <p className="m">{t('link.find.more')}</p>}
        </div>
        {!!fresh.length && (
          <>
            <ul className="findlist">
              {fresh.map((p) => (
                <li key={p}><Option label={p} checked={ticked.includes(p)} onChange={(on) => setTicked((now) => (on ? [...now, p] : now.filter((x) => x !== p)))} /></li>
              ))}
            </ul>
            {over && <p className="note" role="alert">{t('link.find.full')}</p>}
            <div className="row end">
              <Button type="button" className="btn" disabled={!chosen.length || over} onClick={() => { onAdd(addFolders(file, chosen)); setTicked([]); toast.success(t('link.find.added')) }}>{chosen.length ? t('link.find.add', { count: chosen.length }) : t('link.find.addNone')}</Button>
            </div>
          </>
        )}
      </div>
    </Card>
  )
}
