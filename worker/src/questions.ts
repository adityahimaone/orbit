// What a harness may ask, and what goes back. The form is one block at the end of an answer.
// orbit-link reads only its first question; the rest is read here, so a computer needs no update.

export type Asked = { question: string; options: string[]; recommended?: string; why?: string; multiple?: boolean }
export type Question = Asked & { more?: Asked[] }

const MAX_MORE = 4
const FORM = '```question\n{"question": "...", "why": "what depends on it, in one sentence", "options": ["...", "..."], "recommended": "one of the options"}\n```'

/** Goes along with every task, so that nothing is guessed. */
export const ASK = `If you need a decision from the owner before you can go on, do not guess. End your answer with a block in exactly this form, and stop:\n${FORM}\n"why" and "recommended" may be left out, and "options" may be empty for an open question. Add "multiple": true when several options can be picked together. Questions that do not depend on each other can go in the same block as "more": [{"question": "...", "options": ["..."]}], at most ${MAX_MORE}.`

/** For a card that is talked through before anything is built. */
export const INTERVIEW = 'Before you change anything, interview the owner about this task until you both understand it the same way. Walk down each branch of the decisions, and settle what other choices depend on first. Ask one question at a time, with the block described below, and always with the answer you recommend. What the code can tell you, look up instead of asking. Do not change files while the interview goes on. When nothing important is open, or the owner says it is enough, sum up what was decided in a few lines and do the task.'
export const ENOUGH = 'That is enough: ask nothing more. Decide what is still open yourself, as you recommended, and do the task now.'

const words = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

function asked(v: any): Asked | null {
  const question = words(v?.question, 2000)
  if (!question) return null
  const options = [...new Set((Array.isArray(v.options) ? v.options : []).map((o: unknown) => words(o, 300)).filter(Boolean) as string[])].slice(0, 6)
  const recommended = words(v.recommended, 300), why = words(v.why, 500)
  return { question, options, ...(options.includes(recommended) ? { recommended } : {}), ...(why ? { why } : {}), ...(v.multiple === true && options.length > 1 ? { multiple: true } : {}) }
}

/** The whole question of an answer. `first` is what the computer read, and stands when the block cannot be read here. */
export function questionOf(answer: string, first: { question: string; options: string[] }): Question {
  const block = [...answer.matchAll(/```question[ \t]*\n([\s\S]*?)\n[ \t]*```/g)].at(-1)?.[1]
  let v: any
  try { v = JSON.parse(block ?? '') } catch { return first }
  const q = asked(v)
  if (!q) return first
  const more = (Array.isArray(v.more) ? v.more : []).slice(0, MAX_MORE).map(asked).filter((x: Asked | null): x is Asked => !!x)
  return more.length ? { ...q, more } : q
}

/** The words that go back to the harness, and into the comments. An answer that is left empty is the harness's to decide. */
export function answered(q: Question, answers: string[]) {
  const all = [q, ...(q.more ?? [])].map((x, i) => [x.question, answers[i] ?? ''] as const)
  return {
    note: all.map(([question, a]) => `You asked: ${question}\nThe owner answers: ${a || 'Decide this yourself.'}`).join('\n\n'),
    comment: all.map(([question, a]) => `${question}\n→ ${a || '–'}`).join('\n\n'),
  }
}
