// Memory comes back when an app quits, so that is what this offers. It says only what was measured.
import { useEffect, useState } from 'react'
import { size } from './careLogic'
import { c, trouble } from './careWords'
import { call, every, useDoing } from './api'
import type { RamAbout, RamEntry } from './careTypes'
import type { AutoRam, View } from './types'
import { Button, Check, Choice, Sure, Switch, Trouble } from './ui'
import { since } from './words'

const en = {
  title: 'Quit what you do not need', looking: 'Looking', none: 'No app to quit was found.',
  note: 'Apps are asked to quit. One with unsaved work asks you first.',
  inUse: (used: string, total: string) => `Memory ${used} of ${total} in use`,
  quit: (n: number) => (n === 1 ? 'Quit 1 app' : `Quit ${n} apps`), quitSure: 'Quit now?', quitting: 'Asking them to quit, then measuring',
  freed: (s: string) => `Memory in use went down by ${s}, measured 5 seconds after.`, notFreed: 'Memory in use did not go down, measured 5 seconds after.', unmeasured: 'Memory could not be measured.',
  still: (n: string) => `${n} is still open and may be waiting for you.`, force: 'Force quit', forceSure: 'Lose unsaved work?', again: (n: string) => `Open ${n} again`,
  rules: 'Automatic rules', auto: 'Automatic', autoNote: 'When memory stays short for 2 minutes, Orbit warns you for 30 seconds and then asks the ticked apps to quit. Never the app in front, a call app, or anything during a meeting. Never by force.',
  autoPick: 'Apps it may quit', autoNone: 'Tick at least one app, or nothing happens.',
  when: 'When', high: 'Pressure high', critical: 'Almost full', rest: 'Then wait', minutes: (n: number) => `${n} min`, most: 'At most a day', hours: (a: number, b: number) => `Only from ${a}.00 to ${b}.00`,
  soon: (n: string, s: number) => `Closing ${n} in ${s} s`, cancel: 'Cancel',
  history: 'Before', byHand: 'By hand', byItself: 'Automatic',
}
const id: typeof en = {
  title: 'Tutup yang tidak kamu perlukan', looking: 'Memeriksa', none: 'Tidak ada aplikasi yang bisa ditutup.',
  note: 'Aplikasi diminta menutup. Yang punya pekerjaan belum disimpan akan bertanya dulu.',
  inUse: (used, total) => `Memori terpakai ${used} dari ${total}`,
  quit: (n) => `Tutup ${n} aplikasi`, quitSure: 'Tutup sekarang?', quitting: 'Meminta menutup, lalu mengukur',
  freed: (s) => `Memori terpakai turun ${s}, diukur 5 detik setelahnya.`, notFreed: 'Memori terpakai tidak turun, diukur 5 detik setelahnya.', unmeasured: 'Memori tidak bisa diukur.',
  still: (n) => `${n} masih terbuka, mungkin menunggu kamu.`, force: 'Paksa tutup', forceSure: 'Buang yang belum disimpan?', again: (n) => `Buka lagi ${n}`,
  rules: 'Aturan otomatis', auto: 'Otomatis', autoNote: 'Kalau memori sempit selama 2 menit, Orbit memberi peringatan 30 detik lalu meminta aplikasi yang dicentang menutup. Tidak pernah aplikasi di depan, aplikasi panggilan, atau saat rapat. Tidak pernah dipaksa.',
  autoPick: 'Aplikasi yang boleh ditutup', autoNone: 'Centang minimal satu aplikasi, kalau tidak tidak terjadi apa-apa.',
  when: 'Saat', high: 'Tekanan tinggi', critical: 'Hampir penuh', rest: 'Lalu tunggu', minutes: (n) => `${n} mnt`, most: 'Maksimal sehari', hours: (a, b) => `Hanya dari ${a}.00 sampai ${b}.00`,
  soon: (n, s) => `Menutup ${n} dalam ${s} dtk`, cancel: 'Batal',
  history: 'Sebelumnya', byHand: 'Manual', byItself: 'Otomatis',
}
const words = () => (document.documentElement.lang === 'id' ? id : en)

/** What a quit gave back, in words. */
export function outcome(e: Pick<RamEntry, 'before' | 'after'>) {
  const t = words()
  if (e.before === null || e.after === null) return t.unmeasured
  return e.before > e.after ? t.freed(size(e.before - e.after)) : t.notFreed
}

export function FreeRam({ view }: { view: View }) {
  const t = words()
  const [about, set] = useState<RamAbout | null>(null)
  const [ticked, setTicked] = useState<string[]>([])
  const [last, setLast] = useState<RamEntry | null>(null)
  const [more, setMore] = useState(false)
  const doing = useDoing('ram.free')
  const read = () => { call<RamAbout>('ram_about').then(set, () => {}) }
  useEffect(() => { read(); return every(4000, read) }, [])
  const auto = view.settings.ram
  const save = (part: Partial<AutoRam>) => void doing.run('save', () => call('save', { settings: { ...view.settings, ram: { ...auto, ...part } } }))
  const picked = ticked.filter((n) => about?.apps.some((a) => a.name === n))
  const free = () => doing.run('free', async () => { setLast(await call<RamEntry>('ram_free', { names: picked })); setTicked([]); read() })
  // Apps listed for the automatic way stay listed while they are closed.
  const listed = [...new Set([...(about?.apps.map((a) => a.name) ?? []), ...auto.apps])]
  return (
    <div className="tile wide free-ram">
      <h2>{t.title}</h2>
      {about?.mem && <div className="n">{t.inUse(size(about.mem.used), size(about.mem.total))}{about.mem.pressure !== 'normal' && ` · ${c().pressure[about.mem.pressure]}`}</div>}
      {about?.pending && <div className="row" role="alert"><span className="fill">{t.soon(about.pending.apps.join(', '), about.pending.in)}</span><Button small onClick={() => call('ram_cancel').then(read)}>{t.cancel}</Button></div>}
      {!about ? <div className="n" role="status">{t.looking}</div> : about.apps.length ? about.apps.map((a) => (
        <div className="row" key={a.name}>
          <Check label={a.name} on={ticked.includes(a.name)} onChange={(on) => setTicked((old) => (on ? [...old, a.name] : old.filter((n) => n !== a.name)))} />
          <span className="cut fill">{a.name}</span><span className="num">{size(a.memory)}</span>
        </div>
      )) : <div className="n">{t.none}</div>}
      {picked.length > 0 && <Sure tone="primary" small label={t.quit(picked.length)} sure={t.quitSure} busy={doing.busy === 'free'} onYes={free} />}
      <div className="n" role="status">{doing.busy === 'free' ? t.quitting : last ? outcome(last) : t.note}</div>
      {last?.apps.map((name) => (last.still.includes(name) ? (
        <div className="row" key={name}><span className="fill n">{t.still(name)}</span><Sure small label={t.force} sure={t.forceSure} onYes={() => doing.run('force', async () => { await call('ram_force', { name }); setLast({ ...last, still: last.still.filter((n) => n !== name) }) })} /></div>
      ) : (
        <Button small key={name} icon="undo" onClick={() => doing.run('again', () => call('ram_again', { name }))}>{t.again(name)}</Button>
      )))}
      <Trouble text={doing.error && trouble(doing.error)} />
      <Button small aria-expanded={more} onClick={() => setMore(!more)}>{t.rules}</Button>
      {more && (
        <>
          <div className="row"><span className="fill">{t.auto}</span><Switch label={t.auto} on={auto.on} onChange={(on) => save({ on })} /></div>
          <div className="n">{t.autoNote}</div>
          <h2>{t.autoPick}</h2>
          {listed.map((name) => (
            <div className="row" key={name}><Check label={name} on={auto.apps.includes(name)} onChange={(on) => save({ apps: on ? [...auto.apps, name] : auto.apps.filter((n) => n !== name) })} /><span className="cut fill">{name}</span></div>
          ))}
          {auto.on && !auto.apps.length && <div className="n">{t.autoNone}</div>}
          <Choice label={t.when} value={auto.level} options={[{ id: 'warning', label: t.high }, { id: 'critical', label: t.critical }]} onPick={(level) => save({ level })} />
          <h2>{t.rest}</h2>
          <Choice label={t.rest} value={auto.cooldown_minutes} options={[15, 30, 60].map((n) => ({ id: n, label: t.minutes(n) }))} onPick={(cooldown_minutes) => save({ cooldown_minutes })} />
          <h2>{t.most}</h2>
          <Choice label={t.most} value={auto.per_day} options={[1, 3, 5].map((n) => ({ id: n, label: `${n}×` }))} onPick={(per_day) => save({ per_day })} />
          <div className="n">{t.hours(auto.from, auto.to)}</div>
          {!!about?.history.length && <h2>{t.history}</h2>}
          {about?.history.map((e) => (
            <div className="n" key={`${e.at}${e.apps.join()}`}>{`${since(e.at, Math.floor(Date.now() / 1000))} · ${e.auto ? t.byItself : t.byHand} · ${e.apps.join(', ')}. ${outcome(e)}`}</div>
          ))}
        </>
      )}
    </div>
  )
}
