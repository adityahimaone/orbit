import { call, tell } from './api'
import { cardOf, clock, day, mayWrite, nextMeeting } from './logic'
import { type Say, type Sub, useNow } from './Popover'
import type { Focus, Item, Meeting, Today, View } from './types'
import { Button, Chip, type Entry, Icon, IconButton, Menu, Notice, Row, Section } from './ui'
import { problem, reason, span, w } from './words'

const THEN = 3

export function TodayTab({ view, say, open }: { view: View; say: Say; open: (s: Sub) => void }) {
  const t = w(), now = useNow(), today = view.snapshot!.today
  if (view.settings.off.includes('today')) return <Notice icon="today" title={t.modOff}><Button onClick={() => tell('window', { page: 'modules' })}>{t.turnOn}</Button></Notice>
  if (!today) return <Notice icon="today" title={t.todayOff} />
  const next = nextMeeting(today.events, now)
  const write = mayWrite(view)
  const timer = view.focus && !view.settings.off.includes('focus') ? view.focus : null
  // What the timer counts is on top already.
  const [top, ...rest] = today.items.filter((i) => i.key !== timer?.key)
  const doing = { view, say, open, boards: today.boards, write }
  const more = today.total - (today.items.length - rest.length) - Math.min(rest.length, THEN)
  return (
    <>
      {timer && <Timer f={timer} item={today.items.find((i) => i.key === timer.key)} {...doing} />}
      {next && <MeetingRow e={next} now={now} />}
      {today.problems.length > 0 && <p className="hint"><Icon name="alert" size={15} />{t.noted(today.problems.map((p) => t.source[p] ?? p).join(', '))}</p>}
      {top ? <First item={top} {...doing} /> : !timer && (
        <Notice icon="okay" tone="ok" title={t.empty} text={next && next.from > now ? t.emptyNext(next.title || t.meeting, clock(next.from)) : t.emptyText}><Button icon="plus" onClick={() => tell('capture')}>{t.newCard}</Button></Notice>
      )}
      {rest.length > 0 && (
        <Section title={t.then} side={more > 0 && <button type="button" className="link" onClick={() => tell('go', { to: '/today' })}>{t.more(more)}</button>}>
          {rest.slice(0, THEN).map((i) => (
            <Row key={i.key} title={title(i)} note={note(i)}>
              {write && !i.pinned && <IconButton label={t.web.do.pin} icon="flag" onClick={() => mark(i, 'pin', doing)} />}
              <Menu label={t.web.do.more} items={actions(i, doing, true)} />
            </Row>
          ))}
        </Section>
      )}
      <Rest today={today} now={now} />
    </>
  )
}

type Doing = { view: View; say: Say; open: (s: Sub) => void; boards: { id: string; name: string }[]; write: boolean }
type Mark = 'done' | 'later' | 'tomorrow' | 'pin' | 'unpin'

const title = (i: Item) => (i.kind === 'mail' ? w().mail : i.title)
const note = (i: Item) => [i.kind === 'mail' ? w().mailNote : i.context || w().web.kind[i.kind], i.measured ? w().usually(span(i.minutes)) : span(i.minutes)].join(', ')

async function mark(i: Item, action: Mark, { say }: Doing) {
  const t = w()
  try {
    const r = await call<{ queued?: boolean }>('act', { op: 'mark', args: { key: i.key, action } })
    const back = action === 'pin' ? 'unpin' : 'undo'
    say(r.queued ? t.kept : t.web.said[action], action === 'unpin' ? undefined : () => call('act', { op: 'mark', args: { key: i.key, action: back } }))
  } catch (e) {
    say(problem(String(e)))
  }
}

const go = (to: string, say: Say) => { call('go', { to }).catch((e) => say(problem(String(e)))) }
/** The worktree of this card on this computer, if an agent made one here. */
const here = (i: Item, v: View) => !v.settings.off.includes('open') && v.trees.some((x) => x.card === cardOf(i))

/** The timer can start for anything on the list that it does not count already. */
const mayFocus = (i: Item, v: View) => !v.settings.off.includes('focus') && v.focus?.key !== i.key
const focus = (i: Item, say: Say) => { call('focus', { key: i.key }).then(() => say(w().focusOn(span(i.minutes))), (e) => say(problem(String(e)))) }

function Timer({ f, item, ...d }: { f: Focus; item?: Item } & Doing) {
  const t = w(), { say } = d
  const over = f.left === 0
  const act = (what: string, done?: string) => { call('focus_do', { what }).then(() => done && say(done), (e) => say(problem(String(e)))) }
  return (
    <section className="timer" aria-label={t.focus}>
      <h2>{t.focus}</h2><div className="words"><div className="t">{f.title}</div><div className={over ? 'wrn' : 'n'}>{over ? t.timeUp(span(f.worked)) : f.running ? t.left(span(f.left)) : t.pausedLeft(span(f.left))}</div></div>
      <div className="track" aria-hidden="true"><i style={{ transform: `scaleX(${Math.min(1, f.planned ? 1 - f.left / f.planned : 1)})` }} /></div>
      <div className="acts">
        <Button tone="primary" icon="check" onClick={() => act('done', t.timed)}>{t.web.do.done}</Button>
        {over ? <Button onClick={() => act('more')}>{t.moreTime}</Button> : <Button onClick={() => act(f.running ? 'pause' : 'resume')}>{f.running ? t.pause : t.resume}</Button>}
        <Button tone="ghost" onClick={() => act('stop', t.timed)}>{t.enoughNow}</Button>
        {item && here(item, d.view) && <IconButton label={t.openHere} icon="code" onClick={() => d.open({ card: cardOf(item) })} />}
      </div>
    </section>
  )
}

function actions(i: Item, d: Doing, all: boolean): Entry[] {
  const t = w().web.do
  const out: Entry[] = []
  if (all && here(i, d.view)) out.push({ label: w().openHere, icon: 'code', run: () => d.open({ card: cardOf(i) }) })
  if (all && mayFocus(i, d.view)) out.push({ label: w().focus, icon: 'clock', run: () => focus(i, d.say) })
  if (d.write && all) out.push({ label: t.later, icon: 'right', run: () => mark(i, 'later', d) })
  if (d.write) out.push({ label: t.tomorrow, icon: 'today', run: () => mark(i, 'tomorrow', d) })
  if (d.write && i.canDone) out.push({ label: t.done, icon: 'check', run: () => mark(i, 'done', d) })
  if (d.write && i.pinned) out.push({ label: t.unpin, icon: 'flag', run: () => mark(i, 'unpin', d) })
  if (d.write && i.canCard && d.view.reach === 'live') {
    for (const b of d.boards.slice(0, 5)) out.push({ label: `${t.card}: ${b.name}`, icon: 'board', run: () => { call('act', { op: 'tocard', args: { key: i.key, board: b.id } }).then(() => d.say(w().web.said.card), (e) => d.say(problem(String(e)))) } })
  }
  out.push({ label: w().openIn, icon: 'external', run: () => go(i.href, d.say) })
  return out
}

function First({ item: i, ...d }: { item: Item } & Doing) {
  const t = w()
  const done = i.kind === 'mail' && i.canDone && d.write
  return (
    <section className="first">
      <header><h2>{t.first}</h2></header>
      <h1>{title(i)}</h1>
      <div className="n">{note(i)}</div>
      <div className="chips">{i.reasons.map(reason).filter(Boolean).slice(0, 3).map((r) => <Chip key={r}>{r}</Chip>)}</div>
      <div className="acts">
        {here(i, d.view) ? <Button tone="primary" icon="code" onClick={() => d.open({ card: cardOf(i) })}>{t.openHere}</Button>
          : done ? <Button tone="primary" icon="check" onClick={() => mark(i, 'done', d)}>{t.web.do.done}</Button>
          : <Button tone="primary" icon="external" onClick={() => go(i.href, d.say)}>{t.open}</Button>}
        {mayFocus(i, d.view) && <Button icon="clock" onClick={() => focus(i, d.say)}>{t.focus}</Button>}
        {d.write && <Button onClick={() => mark(i, 'later', d)}>{t.web.do.later}</Button>}
        <Menu label={t.web.do.more} items={actions(i, d, false)} />
      </div>
    </section>
  )
}

function MeetingRow({ e, now }: { e: Meeting; now: number }) {
  const t = w(), runs = e.from <= now
  return (
    <div className="meet"><div className="words"><div className="t">{e.title || t.meeting} <span className="soon">{runs ? t.now : t.inTime(span(Math.ceil((e.from - now) / 60)))}</span></div>
      <div className="n">{clock(e.from)} {t.until(clock(e.to))}{e.where && `, ${e.where}`}</div></div>
      {e.join && <Button tone={e.from - now < 600 ? 'primary' : 'plain'} onClick={() => tell('go', { to: e.join })}>{t.join}</Button>}
    </div>
  )
}

function Rest({ today, now }: { today: Today; now: number }) {
  const t = w(), d = day(today, now)
  if (!d) return null
  const [a, b] = [span(d.planned), span(d.free)]
  return (
    <Section title={t.rest} side={t.planned(a, b)}>
      <div className="day" role="img" aria-label={t.dayBar(a, b)}>
        {d.bars.map((x, i) => <span key={i} className={x.kind} style={{ left: `${x.left}%`, width: `${x.width}%` }} />)}<i style={{ left: `${d.now}%` }} />
      </div>
      <div className="ticks" aria-hidden="true">{d.ticks.map((x) => <span key={x.hour} style={{ left: `${x.at}%` }}>{String(x.hour).padStart(2, '0')}</span>)}</div>
    </Section>
  )
}

