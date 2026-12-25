import { useState } from 'react'
import { act } from '../actions'
import { api } from '../api'
import { age, visible } from '../format'
import { t } from '../i18n'
import { reload } from '../live'
import type { SkillImport } from '../types'
import { Button } from '../ui/button'
import { Check } from '../ui/checkbox'
import { Card, Confirm } from '../ui/kit'

const key = (s: SkillImport) => `${s.name}:${s.hash}`
const risky = (s: SkillImport) => s.scripts > 0 || s.runs

/** Skills that wait for the owner. Several can be approved at once, each in the version that this list shows. */
export default function SkillQueue({ waiting, opened, onRead }: { waiting: SkillImport[]; opened: ReadonlySet<string>; onRead: (name: string) => void }) {
  // By version, so that a skill that the computer sent again is not picked any more.
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [asking, setAsking] = useState(false)
  const [at, setAt] = useState(-1)
  const now = Date.now()
  const chosen = waiting.filter((s) => picked.has(key(s)))
  const unread = chosen.filter((s) => risky(s) && !opened.has(key(s)))
  const pick = (list: SkillImport[]) => setPicked(new Set(list.map(key)))
  const toggle = (s: SkillImport, on: boolean) => pick(waiting.filter((x) => (x === s ? on : picked.has(key(x)))))
  const approve = async () => {
    const list = [...chosen]
    let done = 0
    const ok = await act(async () => {
      // One after another, and after a new passkey login it goes on where it was.
      for (; done < list.length; done++) {
        setAt(done)
        await api(`/api/m/tools/skill-imports/${list[done].name}/approve`, 'POST', { hash: list[done].hash })
      }
    }, t('skills.approvedAll', { count: list.length }))
    // The first ones are approved also when a later one is not.
    if (!ok) reload()
    setAt(-1)
  }
  return (
    <Card title={t('skills.waiting', { count: waiting.length })} note={t('skills.waitingNote')} actions={<Button type="button" className="primary small" onClick={() => onRead(waiting[0].name)}>{t('skills.start')}</Button>}>
      {waiting.length > 1 && (
        <div className="toolbar">
          <Check label={t('skills.pickAll')} checked={chosen.length === waiting.length} some={chosen.length > 0} onChange={(on) => pick(on ? waiting : [])} />
          <Button type="button" className="btn small" onClick={() => pick(waiting.filter((s) => !risky(s)))}>{t('skills.pickPlain')}</Button>
          <Button type="button" className="btn small" disabled={!chosen.length || at >= 0} onClick={() => setAsking(true)}>{at >= 0 ? t('skills.approving', { n: at + 1, count: chosen.length }) : t('skills.approvePicked', { count: chosen.length })}</Button>
        </div>
      )}
      <ul className="list">
        {waiting.map((s) => (
          <li key={s.name} className="fix">
            {waiting.length > 1 && <Check label={t('skills.pick', { name: s.name })} checked={picked.has(key(s))} onChange={(on) => toggle(s, on)} />}
            <div>
              <strong className="status">
                {s.name}
                {s.known && <span className="chip">{t('skills.replaces')}</span>}
                {s.runs && <span className="chip warn">{t('skills.command_')}</span>}
                {s.scripts > 0 && <span className="chip warn">{t('skills.scripts', { count: s.scripts })}</span>}
                {opened.has(key(s)) && <span className="chip">{t('skills.opened')}</span>}
              </strong>
              <p className="m">{visible(s.description)}</p>
              <p className="m">{t('skills.sent', { name: s.sender, age: age(s.at, now) })}{s.source && ` · ${s.source.replace('https://github.com/', '')}`}{s.files > 0 && ` · ${t('skills.files', { count: s.files })}`}</p>
            </div>
            <Button type="button" className="btn small" aria-label={`${t('skills.read')}: ${s.name}`} onClick={() => onRead(s.name)}>{t('skills.read')}</Button>
          </li>
        ))}
      </ul>
      {asking && <Confirm title={t('skills.approveTitle', { count: chosen.length })} text={`${t('skills.approveText')}${unread.length ? ` ${t('skills.approveUnread', { count: unread.length, names: unread.map((s) => s.name).join(', ') })}` : ''}`} action={t('skills.approve')} safe onClose={() => setAsking(false)} onYes={approve} />}
    </Card>
  )
}
