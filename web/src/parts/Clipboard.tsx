// Search of the GlazeClip history of one computer. It is asked live and shown here: nothing is stored.
import { useState } from 'react'
import { act, toast } from '../actions'
import { api } from '../api'
import { dateTime } from '../format'
import { t } from '../i18n'
import { useLive } from '../live'
import { Button } from '../ui/button'
import { SearchBox } from '../ui/form'
import { Card, Empty } from '../ui/kit'
import { Picker } from '../ui/picker'

type Computer = { id: string; name: string; online: boolean; old: boolean }
type Clip = { id: string; kind: string; text: string; cut?: boolean; app?: string; bytes: number; pinned?: boolean; at: number }

export default function Clipboard() {
  const computers = useLive<{ computers: Computer[] }>('/api/m/devices/clipboard').data?.computers
  const [chosen, setChosen] = useState('')
  const [query, setQuery] = useState('')
  const [clips, setClips] = useState<Clip[] | null>(null)
  const [busy, setBusy] = useState(false)
  if (!computers?.length) return null
  const machine = computers.find((c) => c.id === chosen) ?? computers.find((c) => c.online) ?? computers[0]
  const search = async () => {
    setBusy(true)
    let found: Clip[] = []
    const ok = await act(async () => { found = ((await api('/api/m/devices/clipboard', 'POST', { machine: machine.id, q: query })) as { clips: Clip[] }).clips }, t('net.clips.searched'))
    setClips(ok ? found : null)
    setBusy(false)
  }
  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => toast.success(t('agents.copied')), () => toast.error(t('agents.copyFailed')))
  // A change goes to the computer the results came from. Switching computers clears them.
  const change = (c: Clip, doing: 'pin' | 'copy') => act(async () => {
    const pinned = !c.pinned
    await api('/api/m/devices/clipboard/act', 'POST', { machine: machine.id, clip: c.id, do: doing, pinned })
    if (doing === 'pin') setClips((all) => all?.map((x) => (x.id === c.id ? { ...x, pinned } : x)) ?? null)
  }, doing === 'copy' ? t('net.clips.put', { name: machine.name }) : t(c.pinned ? 'net.clips.unpinned' : 'net.clips.pinned'))
  const keep = (c: Clip) => act(() => api('/api/m/devices/clipboard/note', 'POST', { text: c.text }), t('net.clips.noted'))
  return (
    <Card title={t('net.clips.title')} note={t('net.clips.note')}>
      <form className="pad row" onSubmit={(e) => { e.preventDefault(); void search() }}>
        <Picker label={t('net.clips.computer')} value={machine.id} onChange={(v) => { setChosen(v); setClips(null) }} options={computers.map((c) => [c.id, c.online ? c.name : t('net.clips.offline', { name: c.name })] as [string, string])} />
        <SearchBox label={t('net.clips.search')} placeholder={t('net.clips.search')} value={query} onChange={setQuery} />
        <Button type="submit" className="primary" disabled={busy || !machine.online || machine.old}>{t('net.clips.find')}</Button>
      </form>
      {machine.old && <p className="pad m">{t('net.clips.old')}</p>}
      {clips && (clips.length ? (
        <ul className="list">
          {clips.map((c, i) => (
            <li key={`${c.at}-${i}`}>
              <div>
                <pre className="cliptext">{c.text || t(`net.clips.kind.${c.kind as 'image'}`)}</pre>
                <p className="m">{[dateTime(new Date(c.at * 1000).toISOString()), c.app, c.cut && t('net.clips.cut'), c.pinned && t('net.clips.isPinned')].filter(Boolean).join(' · ')}</p>
              </div>
              <div className="row">
                {c.kind !== 'image' && c.kind !== 'file' && <Button type="button" className="btn small" onClick={() => copy(c.text)}>{t('agents.copy')}</Button>}
                <Button type="button" className="btn small" onClick={() => change(c, 'copy')}>{t('net.clips.there', { name: machine.name })}</Button>
                <Button type="button" className="btn small" aria-pressed={!!c.pinned} onClick={() => change(c, 'pin')}>{t(c.pinned ? 'net.clips.unpin' : 'net.clips.pin')}</Button>
                {c.kind !== 'image' && c.kind !== 'file' && !c.cut && <Button type="button" className="btn small" onClick={() => keep(c)}>{t('net.clips.note2')}</Button>}
              </div>
            </li>
          ))}
        </ul>
      ) : <Empty>{t('net.clips.none')}</Empty>)}
    </Card>
  )
}
