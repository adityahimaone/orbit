// What may notify the owner on this computer, and how.
import { useEffect, useState } from 'react'
import { call, tell, useDoing } from './api'
import { Head, Sub } from './care'
import { clock } from './logic'
import type { NoteKind, NotesAbout, NotifySettings } from './types'
import { Button, Choice, Icon, type IconName, Menu, Switch, Trouble } from './ui'
import { type Shared, Setting, useSettings } from './Window'
import { problem, w } from './words'

export const KINDS: [NoteKind, IconName][] = [['meeting', 'today'], ['approval', 'shield'], ['ask', 'chat'], ['run', 'okay'], ['alert', 'fail'], ['renewal', 'ren'], ['focus', 'clock'], ['computer', 'dev'], ['app', 'info']]
const LEADS = [1, 5, 10, 15]
const hour = (h: number) => `${String(h).padStart(2, '0')}:00`

export function NotifyPage(p: Shared) {
  const t = w(), { s, save, error } = useSettings(p), n = s.notify
  const set = (part: Partial<NotifySettings>) => save({ notify: { ...n, ...part } })
  const mac = p.about?.os === 'macos', on = !s.off.includes('notify'), paused = p.view.paused_until > 0
  const [about, setAbout] = useState<NotesAbout | null>(null)
  const doing = useDoing()
  const read = () => { call<NotesAbout>('notes_about').then(setAbout, () => {}) }
  useEffect(() => {
    read()
    // The owner may switch a Focus on, or give access, while this page is open.
    addEventListener('focus', read)
    return () => removeEventListener('focus', read)
  }, [n.delivery])
  const hours = (label: string, value: number, run: (h: number) => void) => <Menu label={label} value={hour(value)} items={Array.from({ length: 24 }, (_, h) => ({ label: hour(h), on: h === value, run: () => run(h) }))} />
  return (
    <>
      <Head title={t.notes} />
      <div className="pad"><Trouble text={error || (doing.error && problem(doing.error))} />
        <Setting label={t.notesOn} note={t.notesOnNote}><Switch label={t.notesOn} on={on} onChange={(x) => save({ off: x ? s.off.filter((m) => m !== 'notify') : [...s.off, 'notify'] })} /></Setting>
        {on && <>
          <Setting label={paused ? t.pausedTill(clock(p.view.paused_until)) : t.pauseHour} note={t.pauseNote}><Button small busy={!!doing.busy} onClick={() => doing.run('pause', () => call('notes_pause', { on: !paused }))}>{paused ? t.resume : t.pause}</Button></Setting>
          {mac && <>
            <Setting label={t.delivery} note={t.deliveryNote}><Choice label={t.delivery} value={n.delivery} options={(['cards', 'system'] as const).map((id) => ({ id, label: t.deliveries[id] }))} onPick={(delivery) => set({ delivery })} /></Setting>
            {n.delivery === 'cards' && about && about.uses !== 'none' && <div className={`alert ${about.uses === 'unknown' ? 'wrn' : 'calm'}`} role="status"><Icon name={about.uses === 'cards' ? 'okay' : 'info'} /><div className="fill">{t.uses[about.uses]}</div>{about.uses === 'unknown' && <Button small onClick={() => tell('care_access')}>{t.allowAccess}</Button>}</div>}
          </>}
          {about && <div className={`alert ${about.permission === 'granted' && !about.error ? 'calm' : 'wrn'}`} role="status"><Icon name={about.permission === 'granted' && !about.error ? 'okay' : 'info'} /><div className="fill">
            {t.permission[about.permission]}
            {about.told_at > 0 && <div>{t.lastTold(clock(about.told_at))}</div>}
            {about.error && <div>{t.lastError(about.error)}</div>}
          </div></div>}
          <Setting label={t.tryCard} note={t.tryNote}><Menu label={t.tryCard} value={t.tryIt} items={KINDS.map(([kind]) => ({ label: t.kinds[kind][0], on: false, run: () => { void doing.run('test', () => call('notify_test', { kind })).then(read) } }))} /></Setting>
          <Sub>{t.whatTells}</Sub>
          {KINDS.map(([id, icon]) => {
            const [name, text] = t.kinds[id], yes = !n.off.includes(id)
            return (
              <div className="module" key={id}><Icon name={icon} size={19} /><div className="words"><div className="t">{name}</div><div className="n">{text}</div></div>
                {id === 'meeting' && yes && <Menu label={t.lead} value={t.before(n.meeting_lead)} items={LEADS.map((m) => ({ label: t.before(m), on: m === n.meeting_lead, run: () => set({ meeting_lead: m }) }))} />}
                <Switch label={name} on={yes} onChange={(x) => set({ off: x ? n.off.filter((k) => k !== id) : [...n.off, id] })} /></div>
            )
          })}
          <Sub>{t.quiet}</Sub>
          <Setting label={t.quietHours} note={t.quietNote}><Switch label={t.quietHours} on={n.quiet.on} onChange={(x) => set({ quiet: { ...n.quiet, on: x } })} /></Setting>
          {n.quiet.on && <>
            <Setting label={`${t.quietFrom}, ${t.quietTo.toLowerCase()}`}>{hours(t.quietFrom, n.quiet.from, (from) => set({ quiet: { ...n.quiet, from } }))}{hours(t.quietTo, n.quiet.to, (to) => set({ quiet: { ...n.quiet, to } }))}</Setting>
            <Setting label={t.quietMeetings}><Switch label={t.quietMeetings} on={n.quiet.meetings_through} onChange={(meetings_through) => set({ quiet: { ...n.quiet, meetings_through } })} /></Setting>
          </>}
          <Setting label={t.namesOn} note={t.namesNote}><Switch label={t.namesOn} on={n.names} onChange={(names) => set({ names })} /></Setting>
          <Setting label={t.sound}><Switch label={t.sound} on={n.sound} onChange={(sound) => set({ sound })} /></Setting>
        </>}
      </div>
    </>
  )
}
