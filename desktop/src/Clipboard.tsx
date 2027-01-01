// Search of the GlazeClip history of this computer. Orbit Link reads it and nothing goes further.
import { useState } from 'react'
import { call, useDoing } from './api'
import { Head } from './care'
import { Button, Line, Notice, Trouble } from './ui'
import { problem, w } from './words'

type Clip = { id: string; kind: string; pinned?: boolean; text: string; cut?: boolean; app?: string; at: number }

export function ClipboardPage() {
  const t = w().clips, doing = useDoing()
  const [query, setQuery] = useState('')
  const [clips, setClips] = useState<Clip[] | null>(null)
  const [copied, setCopied] = useState(-1)
  const search = () => void doing.run('find', async () => {
    setCopied(-1)
    setClips(null)
    setClips((await call<{ clips: Clip[] }>('local', { op: 'clips', args: { q: query } })).clips)
  })
  // Through GlazeClip itself, so a picture or a file goes on the clipboard as it was.
  const change = (c: Clip, i: number, what: 'pin' | 'copy') => void doing.run('clip', async () => {
    const pinned = !c.pinned
    await call('local', { op: 'clip', args: { do: what, clip: c.id, pinned } })
    if (what === 'pin') setClips((all) => all?.map((x) => (x.id === c.id ? { ...x, pinned } : x)) ?? null)
    else setCopied(i)
  })
  return (
    <>
      <Head title={t.title} text={t.text} />
      <div className="pad">
        <form onSubmit={(e) => { e.preventDefault(); search() }}>
          <Line label={t.find} value={query} onChange={setQuery} autoFocus />
          <Button type="submit" tone="primary" busy={!!doing.busy}>{t.search}</Button>
        </form>
        <Trouble text={doing.error && problem(doing.error)} />
        {clips?.map((c, i) => (
          <div className="module" key={`${c.at}.${i}`}>
            <div className="words">
              <div className="t">{(c.text || t.kind[c.kind]).slice(0, 300)}</div>
              <div className="n">{[new Date(c.at * 1000).toLocaleString(), c.app, c.cut && t.cut].filter(Boolean).join(' · ')}</div>
            </div>
            <Button small onClick={() => (c.kind === 'image' || c.kind === 'file' ? change(c, i, 'copy') : void navigator.clipboard.writeText(c.text).then(() => setCopied(i)))}>{copied === i ? t.copied : t.copy}</Button>
            <Button small aria-pressed={!!c.pinned} onClick={() => change(c, i, 'pin')}>{c.pinned ? t.unpin : t.pin}</Button>
          </div>
        ))}
        {clips && !clips.length && <Notice icon="board" title={t.none} />}
      </div>
    </>
  )
}
