// The pages about the computer itself: the tab in the popover and the pages of the window.
import { type ReactNode, useEffect, useState } from 'react'
import { above, base, byRule, bend, line, notch, notches, picked, share, short, size, step, thin, treemap } from './careLogic'
import type { AppInfo, Cleaned, DiskMap, LargeFile, Mac, Outcome, Scan, Speed, StartupItem } from './careTypes'
import { c, onWindows, trouble } from './careWords'
import { call, on, put, tell, useDoing, useKept } from './api'
import { Working } from './Working'
import type { FanMode, Settings, View } from './types'
import { Button, Check, Chip, Choice, Icon, IconButton, Menu, Notice, RoundButton, Skeleton, Slider, Sure, Switch, Trouble } from './ui'
import { since, span } from './words'

type ScanStep = { rule: string; done: number; of: number; bytes: number; items: number }
type CleanStep = { done: number; of: number; bytes: number; name: string | null }
on<ScanStep>('care-scan', (s) => put('clean.looked', s))
on<CleanStep>('care-clean', (s) => put('clean.cleared', s))

/** The readings. The Rust side sends new ones while a window looks. */
export function useMac(processes: boolean) {
  const [mac, set] = useState<Mac | null>(null)
  useEffect(() => {
    let gone = false
    const read = () => { call<Mac>('mac_about', { processes }).then((m) => { if (!gone) set(m) }, () => {}) }
    read()
    const off = on<Omit<Mac, 'helper' | 'sensors'>>('machine', (m) => set((old) => (old ? { ...old, ...m } : old)))
    const again = setInterval(read, processes ? 4000 : 15000)
    return () => { gone = true; off(); clearInterval(again) }
  }, [processes])
  return mac
}

const degrees = (t: number | null) => (t === null ? c().unknown : `${Math.round(t)} °C`)
const percent = (n: number | undefined) => (n === undefined ? c().unknown : `${Math.round(n)}%`)

const Meter = ({ value, tone = '' }: { value: number; tone?: string }) => <div className={`meter ${tone}`} aria-hidden="true"><i style={{ transform: `scaleX(${value / 100})` }} /></div>

/** The same folder as a picture: a box as big as what it holds. The list below says it in words. */
function TreeMap({ nodes, open }: { nodes: DiskMap['nodes']; open: (path: string) => void }) {
  const shown = nodes.filter((n) => n.size > 0).slice(0, 16)
  const boxes = treemap(shown.map((n) => n.size), 16, 9)
  if (shown.length < 2) return null
  return (
    <div className="treemap">
      {shown.map((n, i) => {
        const b = boxes[i]
        return (
          <button key={n.path} type="button" className={n.folder ? 'folder' : ''} disabled={!n.folder} aria-label={`${n.name}, ${size(n.size)}`} style={{ left: `${(b.x / 16) * 100}%`, top: `${(b.y / 9) * 100}%`, width: `${(b.w / 16) * 100}%`, height: `${(b.h / 9) * 100}%` }} onClick={() => open(n.path)}>
            {b.w > 2 && b.h > 1.2 && <><span className="cut">{n.name}</span><span className="num">{size(n.size)}</span></>}
          </button>
        )
      })}
    </div>
  )
}

const Spark = ({ series, label, small }: { series: { values: number[]; tone: string }[]; label: string; small?: boolean }) => (
  <svg className={small ? 'spark small' : 'spark'} viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={label}>
    {series.map((s) => <polyline key={s.tone} className={s.tone} points={line(s.values)} />)}
  </svg>
)

function tone(used: number) {
  return used >= 90 ? 'dng' : used >= 75 ? 'wrn' : ''
}

/** The first tab of the popover: all of it at a glance, in as little height as it needs. */
export function MacTab({ view }: { view: View }) {
  const t = c(), mac = useMac(false)
  const [freeing, setFreeing] = useState(false)
  if (view.settings.off.includes('monitor')) return <Notice icon="dev" title={t.off_monitor} />
  if (!mac) return <Skeleton />
  const { now } = mac, fan = now.fans[0]
  const mem = now.mem ? share(now.mem.used, now.mem.total) : 0
  const disk = now.disk ? share(now.disk.total - now.disk.free, now.disk.total) : 0
  const shows = (id: string) => !view.settings.hidden_tiles.includes(id)
  const fans = fan && shows('fan') && !view.settings.off.includes('fans')
  const trend = (label: string, values: number[], tone: string) => values.length > 1 && <Spark small label={`${label}, ${t.lastMinutes}`} series={[{ values, tone }]} />
  const alone = shows('readings') !== shows('memory') ? ' wide' : ''
  return (
    <div className="mac-tiles">
      {shows('readings') && <div className={`tile${alone}`}>
        <div className="tile-top"><h2>{t.cpu}</h2>{!fans && now.cpu_temp !== null && <span className="n">{degrees(now.cpu_temp)}</span>}</div>
        <div className="big-num">{percent(now.cpu?.total)}</div>
        {trend(t.cpu, thin(mac.recent, 'cpu'), 'act')}
      </div>}
      {shows('memory') && <div className={`tile${alone}`}>
        <div className="tile-top"><h2>{t.ram}</h2>{now.mem && <span className={`n ${now.mem.pressure === 'critical' ? 'dng' : now.mem.pressure === 'warning' ? 'wrn' : ''}`}>{t.pressure[now.mem.pressure]}</span>}</div>
        <div className="big-num">{now.mem ? size(now.mem.used) : t.unknown}</div>
        <Meter value={mem} tone={now.mem?.pressure === 'critical' ? 'dng' : now.mem?.pressure === 'warning' ? 'wrn' : ''} />
        <Button small aria-expanded={freeing} onClick={() => setFreeing(!freeing)}>{t.freeRam}<Icon name={freeing ? 'up' : 'down'} size={13} /></Button>
      </div>}
      {shows('memory') && freeing && <FreeRam />}
      {shows('disk') && <div className="tile wide disk-row">
        <div className="words"><div className="tile-top"><h2>{t.disk}</h2><span className="big-num">{now.disk ? t.free(size(now.disk.free)) : t.unknown}</span></div><Meter value={disk} tone={tone(disk)} /></div>
        <RoundButton primary label={t.diskTip} icon="search" disabled={view.settings.off.includes('care')} onClick={() => tell('window', { page: 'clean' })} />
        <RoundButton label={t.detailsTip} icon="info" onClick={() => tell('window', { page: 'mac' })} />
      </div>}
      {fans && <FanQuick view={view} fan={fan} temp={now.cpu_temp} helper={mac.helper} />}
      {shows('network') && <div className="wide net-row"><h2>{t.network}</h2><span className="num">{now.net ? `↑ ${t.perSecond(size(now.net.up))}` : t.unknown}</span>{now.net && <span className="num">{`↓ ${t.perSecond(size(now.net.down))}`}</span>}</div>}
    </div>
  )
}

/** Memory comes back when an app quits, so that is what it offers. Who uses what is only read while this is open. */
function FreeRam() {
  const t = c(), mac = useMac(true), quit = useDoing('mac.quit')
  const [said, say] = useState('')
  const apps = mac?.memory?.filter((p) => p.app && p.app !== 'Orbit' && p.app !== 'Finder').slice(0, 3)
  return (
    <div className="tile wide free-ram">
      <h2>{t.freeRamText}</h2>
      {!apps ? <div className="n" role="status">{t.looking}</div> : apps.length ? apps.map((p) => (
        <div className="row" key={p.pid}><span className="cut fill">{p.name}</span><span className="num">{size(p.memory)}</span>
          <Sure small label={t.quit} aria-label={`${t.quit} ${p.name}`} sure={t.quitSure} onYes={() => quit.run('quit', () => call('care_quit', { name: p.app })).then((ok) => ok && say(t.asked(p.name)))} /></div>
      )) : <div className="n">{t.freeRamNone}</div>}
      <div className="n" role="status">{said || t.freeRamNote}</div>
      <Trouble text={quit.error && trouble(quit.error)} />
    </div>
  )
}

const LEVELS: FanMode[] = ['auto', 'quiet', 'balanced', 'cool', 'burst']

/** The fan as steps: each mode blows harder than the one before it. Manual has its own notches. */
function FanSteps({ mode, rpm, fan, pick }: { mode: FanMode; rpm: number; fan: Mac['now']['fans'][number]; pick: (part: Partial<Settings['fan']>) => void }) {
  const t = c(), all = notches(fan.min, fan.max), at = notch(rpm, all), level = LEVELS.indexOf(mode)
  return (
    <>
      <div className="steps" role="radiogroup" aria-label={t.mode}>
        {LEVELS.map((id, i) => (
          <button key={id} type="button" role="radio" aria-checked={mode === id} className={level > 0 && i > 0 && i <= level ? 'lit' : ''} onClick={() => pick({ mode: id })}>
            <span className="lvl"><i style={{ height: `${20 + i * 20}%` }} /></span>{t.short[id] ?? t.modes[id]}
          </button>
        ))}
      </div>
      <div className="notches" role="radiogroup" aria-label={t.speedSet}>
        <span className="n">{t.modes.manual}</span>
        {all.map((v, i) => <button key={v} type="button" role="radio" aria-checked={mode === 'manual' && i === at} aria-label={t.rpm(v)} className={mode === 'manual' && i <= at ? 'lit' : ''} onClick={() => pick({ mode: 'manual', rpm: v })}><i /></button>)}
        <span className="num">{mode === 'manual' ? t.rpm(all[at]) : ''}</span>
      </div>
    </>
  )
}

const QUICK: FanMode[] = ['auto', 'quiet', 'balanced', 'cool', 'burst', 'manual']

/** The fan in one row. The page of the window has the rest. */
function FanQuick({ view, fan, temp, helper }: { view: View; fan: Mac['now']['fans'][number]; temp: number | null; helper: Mac['helper'] }) {
  const t = c(), s = view.settings.fan
  const doing = useDoing('fan.quick')
  const set = (part: Partial<Settings['fan']>) => void doing.run('save', () => call('save', { settings: { ...view.settings, fan: { ...s, ...part } } }))
  const fans = () => tell('window', { page: 'fans' })
  const speed = Math.max(0, Math.min(1, (fan.rpm - fan.min) / Math.max(1, fan.max - fan.min)))
  return (
    <div className="tile wide fan-quick">
      <div className="tile-top">
        <svg className={`rotor ${fan.rpm > 0 ? 'on' : ''}`} style={{ animationDuration: `${2.4 - speed * 2}s` }} viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          {[0, 120, 240].map((a) => <path key={a} transform={`rotate(${a} 12 12)`} d="M12 11C11 7 12 3 15.5 3.5 18 4 16.5 9 13 11.5z" />)}
          <circle cx="12" cy="12" r="2" />
        </svg>
        <h2>{t.fan}{s.mode === 'custom' && ` · ${t.modes.custom}`}</h2>
        <span className="big-num">{t.rpm(fan.rpm)}{temp !== null && ` · ${Math.round(temp)} °C`}</span>
        <RoundButton label={t.fanSettings} icon="set" onClick={fans} />
      </div>
      {helper.running
        ? <Choice label={t.mode} value={s.mode} options={QUICK.map((id) => ({ id, label: t.short[id] ?? t.modes[id] }))} onPick={(mode) => set({ mode })} />
        : <div className="need"><span className="fill n">{t.needHelper}</span><Button small onClick={fans}>{t.setUpFan}</Button></div>}
      {helper.running && s.mode === 'manual' && <Slider label={t.manualSpeed} value={s.rpm} min={fan.min} max={fan.max} step={100} words={t.rpm} onPick={(rpm) => set({ mode: 'manual', rpm })} />}
      <Trouble text={doing.error && trouble(doing.error)} />
    </div>
  )
}

const Reading = ({ label, value, note }: { label: string; value: string; note?: string }) => <div className="reading"><h2>{label}</h2><div className="big-num">{value}</div>{note && <div className="n">{note}</div>}</div>

type Page = { view: View; save: (part: Partial<Settings>) => void; error: string }

export const Head = ({ title, text, children }: { title: string; text?: string; children?: ReactNode }) => <header className="head"><div><h1>{title}</h1>{text && <p className="n">{text}</p>}</div>{children && <div className="acts">{children}</div>}</header>
export const Line = ({ label, note, children }: { label: string; note?: ReactNode; children?: ReactNode }) => <div className="module"><div className="words"><div className="t">{label}</div>{note && <div className="n">{note}</div>}</div>{children}</div>
export const Sub = ({ children }: { children: ReactNode }) => <h2 className="sub">{children}</h2>

export function MacPage({ error }: Page) {
  const t = c(), mac = useMac(true), win = onWindows()
  const speed = useDoing('mac.speed'), traffic = useDoing('mac.traffic'), quit = useDoing('mac.quit')
  const [fast, setFast] = useKept<Speed | null>('mac.fast', null)
  const [used, setUsed] = useKept<[string, number, number][] | null>('mac.used', null)
  const [said, say] = useState('')
  if (!mac) return <Skeleton />
  const { now } = mac, b = now.battery
  const day = mac.day.length > 1 ? mac.day : mac.recent
  return (
    <>
      <Head title={t.mac} />
      <div className="pad"><Trouble text={error || (quit.error && trouble(quit.error))} /><div role="status" className="n">{said}</div>
        <div className="stats">
          <Reading label={t.cpu} value={percent(now.cpu?.total)} note={now.cpu && !win ? t.load(now.cpu.load.toFixed(1)) : undefined} />
          <Reading label={t.ram} value={now.mem ? size(now.mem.used) : t.unknown} note={now.mem ? (win ? t.pressure[now.mem.pressure] : `${t.pressure[now.mem.pressure]}. ${t.compressed(size(now.mem.compressed))}, ${t.swap(size(now.mem.swap_used))}`) : undefined} />
          {!win && <Reading label={t.temp} value={degrees(now.cpu_temp)} note={now.gpu_temp === null ? undefined : `${t.gpu} ${degrees(now.gpu_temp)}`} />}
          {!win && <Reading label={t.gpu} value={percent(now.gpu ?? undefined)} />}
          <Reading label={t.disk} value={now.disk ? t.free(size(now.disk.free)) : t.unknown} note={now.disk ? `↑ ${t.perSecond(size(now.disk.write))}  ↓ ${t.perSecond(size(now.disk.read))}` : undefined} />
          <Reading label={t.network} value={now.net ? `↓ ${t.perSecond(size(now.net.down))}` : t.unknown} note={now.net ? t.today(size(now.net.sent), size(now.net.received)) : undefined} />
          {b && <Reading label={t.battery} value={`${b.percent}%`} note={[b.charging ? t.charging : b.plugged ? t.plugged : t.onBattery, b.minutes_left && !b.plugged ? t.left(span(b.minutes_left)) : '', b.health !== null ? t.health(b.health) : '', b.cycles !== null ? t.cycles(b.cycles) : '', b.watts !== null ? t.watts(Math.abs(b.watts).toFixed(1)) : ''].filter(Boolean).join(' · ')} />}
        </div>
        {now.cpu && <div className="cores" aria-hidden="true">{now.cpu.cores.map((v, i) => <span key={i} className={i < now.cpu!.efficiency ? 'eff' : ''}><i style={{ transform: `scaleY(${v / 100})` }} /></span>)}</div>}
        <Sub>{t.history}</Sub>
        {day.length > 1 ? <><Spark label={t.lastHistory} series={[{ values: thin(day, 'cpu'), tone: 'act' }, { values: thin(day, 'mem'), tone: 'ok' }]} /><div className="n legend"><span><i className="act" />{t.cpu}</span><span><i className="ok" />{t.ram}</span></div></> : <div className="n">{t.oneReading}</div>}
        {([['memory', t.usesMemory], ['busy', t.usesCpu]] as const).map(([key, title]) => mac[key] && (
          <div key={key}><Sub>{title}</Sub>
            {mac[key]!.slice(0, 5).map((p) => (
              <Line key={p.pid} label={p.name} note={t.usage(size(p.memory), Math.round(p.cpu))}>
                {p.app && p.app !== 'Orbit' && p.app !== 'Finder' && <Sure small label={t.quit} sure={t.quitSure} onYes={() => quit.run('quit', () => call('care_quit', { name: p.app })).then((ok) => ok && say(t.asked(p.name)))} />}
              </Line>
            ))}
          </div>
        ))}
        {!win && <><Sub>{t.network}</Sub>
        <Line label={t.speed} note={fast ? t.speedResult(fast.down.toFixed(0), fast.up.toFixed(0)) : speed.error ? trouble(speed.error) : t.speedNote}><Button small busy={!!speed.busy} onClick={() => speed.run('speed', async () => setFast(await call<Speed>('care_speed')))}>{t.speedRun}</Button></Line>
        <Line label={t.traffic} note={used ? (used.length ? used.map(([n, i, o]) => `${n} ↓${size(i)} ↑${size(o)}`).join(' · ') : t.trafficNone) : t.trafficNote}><Button small busy={!!traffic.busy} onClick={() => traffic.run('traffic', async () => setUsed(await call<[string, number, number][]>('care_traffic')))}>{t.trafficRun}</Button></Line></>}
      </div>
    </>
  )
}

const RISK = { safe: '', check: '', careful: 'wrn' } as const

export function CleanPage({ view }: Page) {
  const t = c()
  const [scan, setScan] = useKept<Scan | null>('clean.scan', null)
  const [ids, setIds] = useKept<Set<number>>('clean.ids', new Set())
  const [open, setOpen] = useKept<Set<string>>('clean.open', new Set())
  const [out, setOut] = useKept<Outcome | null>('clean.out', null)
  const [done, setDone] = useKept<Cleaned[] | null>('clean.history', null)
  const [looked] = useKept<ScanStep | null>('clean.looked', null)
  const [cleared] = useKept<CleanStep | null>('clean.cleared', null)
  const looking = useDoing('clean.scan'), cleaning = useDoing('clean.run'), back = useDoing('clean.back')
  const history = () => { call<Cleaned[]>('care_history').then(setDone, () => setDone([])) }
  useEffect(history, [])
  if (view.settings.off.includes('care')) return <Notice icon="x" title={c().clean} text={c().off_monitor} />
  const run = () => looking.run('scan', async () => {
    setOut(null)
    put('clean.looked', null)
    const s = await call<Scan>('care_scan')
    setScan(s)
    setIds(new Set(s.found.filter((f) => f.ticked).map((f) => f.id)))
  })
  const chosen = scan ? picked(scan.found, ids) : []
  const total = chosen.reduce((a, f) => a + f.size, 0)
  const clean = () => cleaning.run('run', async () => {
    put('clean.cleared', null)
    const r = await call<Outcome>('care_run', { ids: chosen.map((f) => f.id) })
    setOut(r)
    setScan(null)
    history()
  })
  const set = (list: number[], on: boolean) => setIds((old) => { const next = new Set(old); list.forEach((i) => (on ? next.add(i) : next.delete(i))); return next })
  const error = looking.error || cleaning.error || back.error
  return (
    <>
      <Head title={t.clean} text={t.cleanText}>
        {looking.busy ? <Button onClick={() => tell('care_cancel')}>{t.cancel}</Button> : <Button tone={scan ? 'plain' : 'primary'} icon="search" busy={!!cleaning.busy} onClick={run}>{scan ? t.again : t.scanNow}</Button>}
      </Head>
      <div className="pad grows">
        <Trouble text={error && trouble(error)} />
        <div role="status">
          {looking.busy && <Working kind="scan" bytes={looked?.bytes ?? 0} share={looked ? looked.done / looked.of : 0} title={looked ? (t.rules[looked.rule] ?? looked.rule) : t.scanning} detail={looked ? t.foundSoFar(looked.items) : undefined} />}
          {cleaning.busy && <Working kind="clean" bytes={cleared?.bytes ?? 0} share={cleared ? cleared.done / cleared.of : 0} title={t.cleaning} detail={cleared ? `${cleared.done}/${cleared.of} · ${cleared.name ?? ''}` : undefined} />}
          {out && !looking.busy && <Working kind="done" bytes={out.freed + out.trashed} share={1} title={t.cleanDone} />}
          {out && <div className="alert"><Icon name="okay" /><div>{out.freed > 0 && <div><strong>{t.freed(size(out.freed))}</strong></div>}{out.trashed > 0 && <div>{t.trashed(size(out.trashed))}</div>}{out.failed.length > 0 && <div>{t.failed(out.failed.length)} {[...new Set(out.failed.map((f) => trouble(f[1])))].join(' ')}</div>}</div></div>}
        </div>
        {!looking.busy && !cleaning.busy && scan && scan.closed.length > 0 && <Line label={t.closedFolders(scan.closed.length)} note={t.accessNote}><Button small onClick={() => tell('care_access')}>{t.giveAccess}</Button></Line>}
        {!looking.busy && !cleaning.busy && scan && scan.found.length === 0 && <Notice icon="okay" tone="ok" title={t.nothingFound} />}
        {!looking.busy && !cleaning.busy && scan && (['developer', 'system', 'browser'] as const).map((g) => {
          const rules = byRule(scan.found).filter((r) => r.group === g)
          return rules.length > 0 && (
            <div key={g}><Sub>{t.group[g]}</Sub>
              {rules.map((r) => {
                const free = r.items.filter((f) => !f.busy), all = free.length > 0 && free.every((f) => ids.has(f.id)), some = free.some((f) => ids.has(f.id))
                const first = r.items[0], shown = open.has(r.rule)
                return (
                  <div key={r.rule} className="found">
                    <div className="module">
                      <Check label={t.rules[r.rule] ?? r.rule} on={all ? true : some ? 'mixed' : false} disabled={free.length === 0} onChange={(x) => set(free.map((f) => f.id), x)} />
                      <div className="words"><div className="t">{t.rules[r.rule] ?? r.rule}</div><div className="n">{first.busy ? t.openFirst(first.busy) : `${t.risk[first.risk]} · ${first.action === 'trash' ? t.toTrash : t.forGood}`}</div></div>
                      {first.risk === 'careful' && <Chip tone={RISK.careful}>{t.risk.careful}</Chip>}
                      <span className="num">{size(r.size)}</span>
                      <IconButton label={t.rules[r.rule] ?? r.rule} icon={shown ? 'down' : 'right'} aria-expanded={shown} onClick={() => setOpen((o) => { const next = new Set(o); if (shown) next.delete(r.rule); else next.add(r.rule); return next })} />
                    </div>
                    {shown && r.items.slice(0, 100).map((f) => (
                      <div className="module child" key={f.id}>
                        <Check label={f.name} on={ids.has(f.id) && !f.busy} disabled={!!f.busy} onChange={(x) => set([f.id], x)} />
                        <div className="words"><div className="t">{f.name}</div><div className="n">{short(f.path)}</div></div>
                        <span className="num">{size(f.size)}</span>
                        <IconButton label={t.show} icon="external" onClick={() => tell('care_reveal', { path: f.path })} />
                      </div>
                    ))}
                  </div>
                )
              })}
            </div>
          )
        })}
        {!looking.busy && !scan && done && (
          <><Sub>{t.cleaned}</Sub>
            {done.length === 0 && <div className="n">{t.noneCleaned}</div>}
            {done.slice(0, 50).map((d) => (
              <Line key={`${d.at}${d.path}`} label={short(d.path)} note={`${size(d.size)} · ${since(d.at, Math.floor(Date.now() / 1000))}`}>
                {d.now && <Button small icon="undo" busy={back.busy === d.now} onClick={() => back.run(d.now!, () => call('care_restore', { now: d.now })).then(history)}>{t.restore}</Button>}
              </Line>
            ))}
          </>
        )}
      </div>
      {!looking.busy && scan && scan.found.length > 0 && (
        <footer className="decide"><span className="n" role="status">{t.ticked(size(total))}</span><span className="fill" /><Sure label={t.cleanIt(size(total))} sure={t.cleanSure} disabled={chosen.length === 0} busy={!!cleaning.busy} onYes={clean} /></footer>
      )}
    </>
  )
}

function FileRow({ file, on: ticked, set }: { file: LargeFile; on: boolean; set: (on: boolean) => void }) {
  const t = c(), name = base(file.path)
  return (
    <div className="module">
      <Check label={name} on={ticked} onChange={set} />
      <div className="words"><div className="t">{name}</div><div className="n">{short(file.path)}{file.read > 0 && ` · ${t.opened(new Date(file.read * 1000).toLocaleDateString(document.documentElement.lang))}`}</div></div>
      <span className="num">{size(file.size)}</span>
      <IconButton label={t.show} icon="external" onClick={() => tell('care_reveal', { path: file.path })} />
    </div>
  )
}

export function FilesPage({ view, save }: Page) {
  const t = c()
  const [tab, setTab] = useKept<'large' | 'doubles' | 'map'>('files.tab', 'large')
  const [large, setLarge] = useKept<LargeFile[] | null>('files.large', null)
  const [doubles, setDoubles] = useKept<LargeFile[][] | null>('files.doubles', null)
  const [map, setMap] = useKept<DiskMap | null>('files.map', null)
  const [ids, setIds] = useKept<Set<string>>('files.ids', new Set())
  const [said, say] = useKept('files.said', '')
  const looking = useDoing('files.look'), moving = useDoing('files.move')
  if (view.settings.off.includes('care')) return <Notice icon="x" title={t.files} text={t.off_monitor} />
  const find = (at?: string) => looking.run('find', async () => {
    say('')
    setIds(new Set())
    if (tab === 'large') setLarge(await call<LargeFile[]>('care_large'))
    else if (tab === 'doubles') setDoubles(await call<LargeFile[][]>('care_doubles'))
    else setMap(await call<DiskMap>('care_map', { at: at ?? null }))
  })
  const move = (paths: string[]) => moving.run('move', async () => {
    const r = await call<Outcome>('care_trash', { paths, doubles: tab === 'doubles' })
    say([t.trashed(size(r.trashed)), r.failed.length ? t.failed(r.failed.length) : ''].filter(Boolean).join(' '))
    const stays = new Set(r.failed.map((f) => f[0])), went = new Set(paths.filter((p) => !stays.has(p)))
    setIds(new Set())
    setLarge((l) => l && l.filter((f) => !went.has(f.path)))
    if (tab === 'doubles') setDoubles(await call<LargeFile[][]>('care_doubles'))
    if (tab === 'map') setMap(await call<DiskMap>('care_map', { at: map?.at ?? null }))
  })
  const tick = (p: string) => (on: boolean) => setIds((old) => { const next = new Set(old); if (on) next.add(p); else next.delete(p); return next })
  const error = looking.error || moving.error
  const text = { large: t.largeText, doubles: t.doublesText, map: t.mapText }[tab]
  const most = map?.nodes[0]?.size ?? 0
  return (
    <>
      <Head title={t.files} text={text}>
        {looking.busy ? <Button onClick={() => tell('care_cancel')}>{t.cancel}</Button> : <Button tone="primary" icon="search" onClick={() => find(map?.at)}>{t.find}</Button>}
      </Head>
      <div className="pad grows">
        <Choice label={t.files} value={tab} options={[{ id: 'large', label: t.large }, { id: 'doubles', label: t.doubles }, { id: 'map', label: t.map }]} onPick={(x) => { setTab(x); setIds(new Set()); say('') }} />
        {tab === 'doubles' && <Line label={t.in}><div className="chips" role="group" aria-label={t.in}>{Object.entries(t.folder).map(([id, label]) => <button key={id} type="button" aria-pressed={view.settings.doubles_in.includes(id)} onClick={() => save({ doubles_in: view.settings.doubles_in.includes(id) ? view.settings.doubles_in.filter((x) => x !== id) : [...view.settings.doubles_in, id] })}>{label}</button>)}</div></Line>}
        <Trouble text={error && trouble(error)} />
        <div role="status" className="n">{looking.busy ? t.looking : said}</div>
        {looking.busy && <Working kind="scan" bytes={0} share={0} title={t.looking} />}
        {!looking.busy && tab === 'large' && large && (large.length ? large.map((f) => <FileRow key={f.path} file={f} on={ids.has(f.path)} set={tick(f.path)} />) : <Notice icon="okay" title={t.noLarge} />)}
        {!looking.busy && tab === 'doubles' && doubles && (doubles.filter((g) => g.length > 1).length ? doubles.filter((g) => g.length > 1).map((g) => (
          <div key={g[0].path}><Sub>{`${t.copies(g.length)}, ${size(g[0].size)}`}</Sub>{g.map((f) => <FileRow key={f.path} file={f} on={ids.has(f.path)} set={tick(f.path)} />)}</div>
        )) : <Notice icon="okay" title={t.noDoubles} />)}
        {!looking.busy && tab === 'map' && map && (
          <>
            <Line label={map.at === map.home ? t.home : short(map.at)}>{map.at !== map.home && <Button small icon="left" onClick={() => find(above(map.at))}>{t.up}</Button>}</Line>
            <TreeMap nodes={map.nodes} open={(path) => find(path)} />
            {map.nodes.slice(0, 100).map((n) => (
              <div className="module" key={n.path}>
                <Icon name={n.folder ? 'board' : 'log'} />
                <div className="words"><div className="t">{n.name}</div><Meter value={share(n.size, most)} /></div>
                <span className="num">{size(n.size)}</span>
                {n.folder && <IconButton label={`${w_open()} ${n.name}`} icon="right" onClick={() => find(n.path)} />}
                {n.free && <Sure small label={t.trash} sure={t.sure} busy={moving.busy === 'move'} onYes={() => move([n.path])} />}
              </div>
            ))}
          </>
        )}
      </div>
      {tab !== 'map' && ids.size > 0 && <footer className="decide"><span className="fill" /><Sure label={t.moveTrash(ids.size)} sure={t.sure} busy={!!moving.busy} onYes={() => move([...ids])} /></footer>}
    </>
  )
}
const w_open = () => (document.documentElement.lang === 'id' ? 'Buka' : 'Open')

export function AppsPage({ view }: Page) {
  const t = c(), win = onWindows()
  const [apps, setApps] = useKept<AppInfo[] | null>('apps.list', null)
  const [one, setOne] = useKept<{ app: AppInfo; left: LargeFile[] } | null>('apps.one', null)
  const [ids, setIds] = useKept<Set<string>>('apps.ids', new Set())
  const [said, say] = useKept('apps.said', '')
  const looking = useDoing('apps.look'), moving = useDoing('apps.remove')
  if (view.settings.off.includes('care')) return <Notice icon="x" title={t.apps} text={t.off_monitor} />
  const list = () => looking.run('list', async () => { setOne(null); setApps(await call<AppInfo[]>('care_apps')) })
  const look = (app: AppInfo) => looking.run(app.path, async () => {
    say('')
    const left = await call<LargeFile[]>('care_leftovers', { path: app.path })
    setOne({ app, left })
    setIds(new Set(left.map((f) => f.path)))
  })
  const remove = () => moving.run('remove', async () => {
    const { app } = one!
    const r = await call<Outcome>('care_uninstall', { path: app.path, also: [...ids] })
    say(r.failed.length ? `${t.failed(r.failed.length)} ${trouble(r.failed[0][1])}` : t.removed(app.name))
    setOne(null)
    setApps((l) => l && l.filter((a) => a.path !== app.path || r.failed.some((f) => f[0] === a.path)))
  })
  // On Windows the program's own uninstaller opens, and it asks the rest.
  const start = (app: AppInfo) => moving.run(app.path, async () => { say(''); await call('care_uninstall', { path: app.path, also: [] }); say(t.uninstaller(app.name)) })
  const error = looking.error || moving.error
  return (
    <>
      <Head title={t.apps} text={t.appsText}>{one ? <Button icon="left" onClick={() => setOne(null)}>{t.apps}</Button> : <Button tone={apps ? 'plain' : 'primary'} busy={looking.busy === 'list'} onClick={list}>{t.listApps}</Button>}</Head>
      <div className="pad grows">
        <Trouble text={error && trouble(error)} />
        <div role="status" className="n">{said}</div>
        {looking.busy === 'list' && <Skeleton />}
        {!one && apps && apps.length === 0 && <Notice icon="okay" title={t.noApps} />}
        {!one && apps?.map((a) => <Line key={a.path} label={a.name} note={[a.version, a.size ? size(a.size) : ''].filter(Boolean).join(' · ')}>
          {win ? <Sure small label={t.uninstall} sure={t.openUninstaller} busy={moving.busy === a.path} onYes={() => start(a)} /> : <Button small busy={looking.busy === a.path} onClick={() => look(a)}>{t.uninstall}</Button>}
        </Line>)}
        {one && (
          <>
            <Line label={one.app.name} note={short(one.app.path)}><span className="num">{size(one.app.size)}</span></Line>
            <Sub>{t.alsoLeft}</Sub>
            {one.left.length === 0 && <div className="n">{t.noLeft}</div>}
            {one.left.map((f) => <FileRow key={f.path} file={f} on={ids.has(f.path)} set={(on) => setIds((old) => { const next = new Set(old); if (on) next.add(f.path); else next.delete(f.path); return next })} />)}
          </>
        )}
      </div>
      {one && <footer className="decide"><span className="fill" /><Sure label={t.uninstall} sure={t.uninstallSure} busy={!!moving.busy} onYes={remove} /></footer>}
    </>
  )
}

const TOOLS = ['purge', 'dns', 'spotlight', 'openwith', 'brew', 'docker'] as const
const WIN_TOOLS = ['dns', 'recycle', 'docker'] as const

export function ToolsPage({ view }: Page) {
  const t = c()
  const [items, setItems] = useKept<StartupItem[] | null>('tools.startup', null)
  const [said, say] = useKept<Record<string, string>>('tools.said', {})
  const doing = useDoing('tools.run'), starting = useDoing('tools.start')
  const off = view.settings.off.includes('care')
  const read = () => { call<StartupItem[]>('care_startup').then(setItems, () => setItems([])) }
  useEffect(() => { if (!off) read() }, [off])
  if (off) return <Notice icon="x" title={t.tools} text={t.off_monitor} />
  return (
    <>
      <Head title={t.tools} />
      <div className="pad">
        <Trouble text={(doing.error && trouble(doing.error)) || (starting.error && trouble(starting.error))} />
        <Sub>{t.toolkit}</Sub>
        {(onWindows() ? WIN_TOOLS : TOOLS).map((op) => {
          const run = () => doing.run(op, async () => { const r = await call<string>('care_tool', { op }); say((s) => ({ ...s, [op]: r || t.done })) })
          return (
            <Line key={op} label={t.tool[op][0]} note={said[op] || t.tool[op][1]}>
              {op === 'recycle' ? <Sure small label={t.run} sure={t.emptySure} busy={doing.busy === op} onYes={run} /> : <Button small busy={doing.busy === op} onClick={run}>{t.run}</Button>}
            </Line>
          )
        })}
        <div className="n">{t.shredNote}</div>
        <Sub>{t.startup}</Sub>
        <div className="n">{t.startupText} {t.loginItems}</div>
        {items === null && <Skeleton />}
        {items?.map((i) => (
          <Line key={`${i.path} ${i.label}`} label={i.label} note={i.own ? short(i.path) : `${t.others} · ${i.path}`}>
            {i.own && !i.kept && <Switch label={i.label} on={i.on} onChange={(on) => starting.run(i.label, () => call('care_startup_set', { label: i.label, on })).then(read)} />}
          </Line>
        ))}
      </div>
    </>
  )
}

const MODES: FanMode[] = ['auto', 'manual', 'burst', 'quiet', 'balanced', 'cool', 'custom']
const RULE_MODES: FanMode[] = ['quiet', 'balanced', 'cool', 'custom']

export function FansPage({ view, save, error }: Page) {
  const t = c(), mac = useMac(false), s = view.settings.fan
  const helper = useDoing()
  if (view.settings.off.includes('fans')) return <Notice icon="x" title={t.fans} text={t.off_monitor} />
  if (!mac) return <Skeleton />
  const { now } = mac, fan = now.fans[0], h = mac.helper
  const set = (part: Partial<Settings['fan']>) => save({ fan: { ...s, ...part } })
  const ready = h.running && !!fan
  const rule = (label: string, key: 'agent' | 'battery') => (
    <Line label={label}>
      <Menu label={label} value={s[key] ? t.modes[s[key]!] : t.keepAuto} items={[null, ...RULE_MODES].map((m) => ({ label: m ? t.modes[m] : t.keepAuto, on: s[key] === m, run: () => set({ [key]: m }) }))} />
    </Line>
  )
  return (
    <>
      <Head title={t.fans} text={t.fanText} />
      <div className="pad">
        <Trouble text={error || (helper.error && trouble(helper.error))} />
        {h.gave && t.gave[h.gave] && <div className="alert wrn" role="status"><Icon name="alert" /><div>{t.gave[h.gave]}</div></div>}
        <div className="stats">
          <Reading label={t.fan} value={fan ? t.rpm(fan.rpm) : t.noFan} note={fan ? t.range(fan.min, fan.max) : undefined} />
          <Reading label={t.temp} value={degrees(now.cpu_temp)} note={t.readOnlyFan(mac.sensors)} />
        </div>
        {fan && (
          <>
            <Sub>{t.mode}</Sub>
            <div className="fan-quick">
              <FanSteps mode={s.mode} rpm={s.rpm} fan={fan} pick={set} />
              <Line label={t.modes.custom} note={t.curveText}><Switch label={t.modes.custom} on={s.mode === 'custom'} onChange={(on) => set({ mode: on ? 'custom' : 'auto' })} /></Line>
            </div>
            {!ready && s.mode !== 'auto' && <div className="n" role="status">{trouble('no_helper')}</div>}
            <Line label={t.burstFor}><Choice label={t.burstFor} value={s.burst_minutes} options={[10, 30, 60, 0].map((id) => ({ id, label: t.minutes(id) }))} onPick={(burst_minutes) => set({ burst_minutes })} /></Line>
            {s.mode === 'custom' && (
              <>
                <Sub>{t.curve}</Sub>
                {s.custom.map(([temp, speed], i) => (
                  <Line key={temp} label={t.at(temp)} note={`${Math.round(speed * 100)}%`}>
                    <Button small aria-label={`${t.slower}, ${t.at(temp)}`} onClick={() => set({ custom: bend(s.custom, i, -0.1) })}>{'−'}</Button>
                    <Button small aria-label={`${t.faster}, ${t.at(temp)}`} onClick={() => set({ custom: bend(s.custom, i, 0.1) })}>{'+'}</Button>
                  </Line>
                ))}
              </>
            )}
            <Sub>{t.rulesHead}</Sub>
            {rule(t.whenAgent, 'agent')}
            {rule(t.whenBattery, 'battery')}
          </>
        )}
        <Sub>{t.helper}</Sub>
        <div className="n">{t.helperText}</div>
        <Line label={h.running ? t.helperOn : h.installed ? t.helperDown : h.bundled ? t.helper : t.noBundle} note={h.sum ? t.helperSum(h.sum) : undefined}>
          {h.bundled && (!h.running || h.old) && <Button small tone="primary" icon="key" busy={helper.busy === 'install'} onClick={() => helper.run('install', () => call('helper_install'))}>{h.installed ? t.replace : t.install}</Button>}
          {h.installed && <Sure small label={t.remove} sure={t.removeSure} busy={helper.busy === 'remove'} onYes={() => helper.run('remove', () => call('helper_remove'))} />}
        </Line>
      </div>
    </>
  )
}
