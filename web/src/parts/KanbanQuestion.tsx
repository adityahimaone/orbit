import { useEffect, useRef, useState } from 'react'
import { send } from '../actions'
import { t } from '../i18n'
import { useLive } from '../live'
import type { KanbanAsked, KanbanOpenQuestion, KanbanQuestion as Question, KanbanQuestions } from '../types'
import { Button } from '../ui/button'
import { TextArea, TextField } from '../ui/form'
import { Icon } from '../ui/icons'
import { Modal } from '../ui/kit'
import { HarnessTag } from './HarnessTag'

type Reply = { picked: string[]; words: string }
const BLANK: Reply = { picked: [], words: '' }
/** What goes back for one question: the picked options, then the owner's own words. */
const wordsOf = (r: Reply) => [r.picked.join(', '), r.words.trim()].filter(Boolean).join('. ')

/** One question with its options as rows. Number keys pick from the first question. */
function One({ q, reply, onChange, keys, autoFocus }: { q: KanbanAsked; reply: Reply; onChange: (r: Reply) => void; keys: boolean; autoFocus?: boolean }) {
  const pick = (o: string) => onChange({ ...reply, picked: reply.picked.includes(o) ? reply.picked.filter((x) => x !== o) : q.multiple ? [...reply.picked, o] : [o] })
  const latest = useRef(pick)
  latest.current = pick
  useEffect(() => {
    if (!keys) return
    const key = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest('input, textarea')) return
      const o = q.options[Number(e.key) - 1]
      if (o) { e.preventDefault(); latest.current(o) }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [keys, q])
  return (
    <section className="asked">
      <h3>{q.question}</h3>
      {q.why && <p className="m">{q.why}</p>}
      {!!q.options.length && (
        <div className="answers" role="group" aria-label={q.question}>
          {q.options.map((o, i) => (
            <Button key={o} type="button" className="answer" aria-pressed={reply.picked.includes(o)} autoFocus={autoFocus && o === (q.recommended ?? q.options[0])} onClick={() => pick(o)}>
              {keys ? <kbd aria-hidden="true">{i + 1}</kbd> : <i aria-hidden="true" />}
              <span>{o}</span>
              {o === q.recommended && <span className="chip">{t('kanban.ask.recommended')}</span>}
              {reply.picked.includes(o) && <Icon name="check" size={16} />}
            </Button>
          ))}
        </div>
      )}
      {q.options.length
        ? <TextField label={t('kanban.ask.own')} placeholder={t('kanban.ask.ownHint')} value={reply.words} onChange={(words) => onChange({ ...reply, words })} maxLength={2000} autoComplete="off" />
        : <TextArea label={t('kanban.run.answer')} placeholder={t('kanban.ask.openHint')} value={reply.words} onChange={(words) => onChange({ ...reply, words })} rows={3} autoFocus={autoFocus} />}
    </section>
  )
}

/** Answers a harness. In an interview it goes on asking until the owner says it is enough. */
export function QuestionForm({ card, question, interview, onDone, onLater, focus }: { card: string; question: Question; interview: boolean; onDone?: () => void; onLater?: () => void; focus?: boolean }) {
  const all = [question, ...(question.more ?? [])]
  const [replies, setReplies] = useState<Reply[]>(() => all.map(() => BLANK))
  const [busy, setBusy] = useState(false)
  const answers = replies.map(wordsOf)
  const open = answers.filter((a) => !a).length
  const advice = all.every((q) => q.recommended)
  const reply = async (words: string[], enough = false) => {
    if (busy) return
    setBusy(true)
    const ok = await send(`/api/m/kanban/cards/${card}/answer`, 'POST', { answers: words, enough }, t(enough ? 'kanban.ask.enoughSaid' : 'kanban.run.answered'))
    setBusy(false)
    if (ok) onDone?.()
  }
  return (
    // Enter in a field sends once every question has an answer; the button also sends a part of them.
    <form
      className="questions" onSubmit={(e) => { e.preventDefault(); if (!open) void reply(answers) }}
      onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && open < all.length) { e.preventDefault(); void reply(answers) } }}
    >
      {all.map((q, i) => <One key={i} q={q} keys={!!focus && all.length === 1} autoFocus={focus && !i} reply={replies[i]} onChange={(r) => setReplies(replies.map((x, j) => (j === i ? r : x)))} />)}
      {all.length > 1 && open > 0 && open < all.length && <p className="m">{t('kanban.ask.leftOpen', { count: open })}</p>}
      <footer className="row end">
        {onLater && <Button type="button" className="btn" onClick={onLater}>{t('kanban.ask.later')}</Button>}
        {interview && <Button type="button" className="btn" disabled={busy} onClick={() => reply(answers, true)}>{t('kanban.ask.enough')}</Button>}
        {advice && open === all.length
          ? <Button type="button" className="primary" disabled={busy} onClick={() => reply(all.map((q) => q.recommended!))}>{t('kanban.ask.takeAdvice')}</Button>
          : <Button type="button" className="primary" disabled={busy || open === all.length} onClick={() => reply(answers)}>{t('kanban.run.send')}</Button>}
      </footer>
    </form>
  )
}

const LATER = 'orbit.kanban.later'
const putOff = () => (sessionStorage.getItem(LATER) ?? '').split(' ')

/**
 * Shows a question of a harness as soon as it is there, unless something else is being done
 * (`quiet`). `wanted` is a card whose question was asked for. "Later" keeps one away until then.
 */
export function Questions({ quiet, wanted, onClose, open }: { quiet: boolean; wanted: string | null; onClose: () => void; open: (q: KanbanOpenQuestion) => void }) {
  const q = useLive<KanbanQuestions>('/api/m/kanban/questions')
  const [later, setLater] = useState(putOff)
  const [sent, setSent] = useState<string[]>([])
  const all = (q.data?.questions ?? []).filter((x) => !sent.includes(x.id))
  const now = all.find((x) => x.card_id === wanted) ?? (quiet ? undefined : all.find((x) => !later.includes(x.id)))
  // Asked for, but answered in the meantime.
  const gone = !!wanted && !!q.data && !now
  useEffect(() => { if (gone) onClose() }, [gone])
  if (!now) return null
  const away = () => { const next = [...later, now.id].slice(-50); sessionStorage.setItem(LATER, next.join(' ')); setLater(next); onClose() }
  return (
    <Modal key={now.id} title={t(now.interview ? 'kanban.ask.interviewTitle' : 'kanban.ask.questionTitle')} note={t(now.interview ? 'kanban.ask.round' : 'kanban.ask.waiting', { count: now.interview ? now.round : all.length })} className="asking" onClose={away}>
      <div className="askedby">
        <HarnessTag id={now.harness} />
        <Button type="button" className="textlink" onClick={() => { away(); open(now) }}>{now.title}</Button>
        <span className="m mono">{`${now.workspace} · ${now.machine_name}`}</span>
      </div>
      {now.summary && <p className="cardtext context">{now.summary}</p>}
      <QuestionForm focus card={now.card_id} question={now.question} interview={now.interview} onLater={away} onDone={() => { setSent([...sent, now.id]); onClose() }} />
    </Modal>
  )
}
