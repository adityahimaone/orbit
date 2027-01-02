// Testing the keys of a provider and picking models from what it lists. The gateway does the test
// and answers with names and numbers; what is picked is signed like any other change.
import { useEffect, useMemo, useState } from 'react'
import { failed } from '../actions'
import { api } from '../api'
import { type Checked, type Found, type GatewaySnapshot, type Overrides, withModels } from '../gateway'
import { t } from '../i18n'
import { Button } from '../ui/button'
import { Option } from '../ui/checkbox'
import { SearchBox, Wrong } from '../ui/form'
import { Empty, Modal, Skeleton, Status } from '../ui/kit'
import { money, tokens } from './gateway/money'

/** The gateway asks for work every 20 seconds, and slow providers need some more. */
const PATIENCE = 100_000
const EVERY = 2000
/** More rows than this are found by searching, and the gateway keeps no more models than `MOST`. */
const SHOWN = 60
const MOST = 200

const mark = { ok: 'ok', rejected: 'danger', no_credit: 'danger', limited: 'warn', unproven: 'unknown', no_answer: 'warn' } as const

export function Check({ snapshot, provider, can, send, onClose }: { snapshot: GatewaySnapshot; provider: string; can: boolean; send: (o: Overrides) => Promise<boolean>; onClose: () => void }) {
  const [round, setRound] = useState(0)
  const [result, setResult] = useState<Checked | null>(null)
  const [late, setLate] = useState(false)
  // The ones the gateway has already start out picked.
  const [had] = useState(() => (snapshot.overrides.providers?.[provider]?.models ?? []).map((m) => m.name))
  const [picked, setPicked] = useState(had)
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let over = false
    const until = Date.now() + PATIENCE
    const look = async () => {
      // One missed answer on a bad line is no reason to stop.
      const r = await api<{ result: Checked | null }>(`/api/m/gateway/check/${encodeURIComponent(provider)}`).catch(() => null)
      if (over) return
      if (r?.result) setResult(r.result)
      else if (Date.now() > until) setLate(true)
      else timer = setTimeout(() => { void look() }, EVERY)
    }
    api('/api/m/gateway/check', 'POST', { provider }).then(() => { if (!over) void look() }, (e) => { if (!over) { failed(e); setLate(true) } })
    return () => { over = true; clearTimeout(timer) }
  }, [provider, round])

  const again = () => { setResult(null); setLate(false); setRound((n) => n + 1) }
  const matches = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    const hit = (m: Found) => words.every((w) => m.name.toLowerCase().includes(w))
    return (result?.models ?? []).filter(hit).sort((a, b) => Number(had.includes(b.name)) - Number(had.includes(a.name)))
  }, [result, q, had])
  const names = matches.map((m) => m.name)
  const all = names.length > 0 && names.every((n) => picked.includes(n))
  const toggleAll = (on: boolean) => setPicked((l) => (on ? [...new Set([...l, ...names])] : l.filter((n) => !names.includes(n))))
  const save = async () => {
    setBusy(true)
    if (await send(withModels(snapshot, provider, result!.models, picked))) onClose()
    else setBusy(false)
  }
  const line = (m: Found) => [
    m.price_in !== undefined && m.price_out !== undefined ? t('gateway.price', { in: money(m.price_in), out: money(m.price_out) }) : t('gateway.check.noPrice'),
    m.context && t('gateway.check.context', { n: tokens(m.context) }),
    m.reference && t('gateway.check.reference'),
  ].filter(Boolean).join(' · ')

  return (
    <Modal title={t('gateway.check.title', { name: provider })} onClose={onClose} className="wide">
      {late ? <><Wrong id="check-late" text={t('gateway.check.late')} /><div className="row end"><Button type="button" className="btn" onClick={again}>{t('gateway.check.again')}</Button></div></> : !result ? (
        <><p className="m" role="status">{t('gateway.check.running')}</p><Skeleton rows={4} /></>
      ) : (
        <>
          <ul className="list gwcheck">
            {result.keys.map((k) => (
              <li key={k.key}>
                <div><p>{k.key}</p>{k.result !== 'ok' && <p className="m">{t(`gateway.check.why.${k.result}`)}</p>}</div>
                <Status s={mark[k.result]} label={t(`gateway.check.result.${k.result}`)} />
              </li>
            ))}
          </ul>
          <h3>{t('gateway.cards.models')}</h3>
          {!result.listed ? <Empty>{t('gateway.check.noList')}</Empty> : !result.models.length ? <Empty>{t('gateway.check.none')}</Empty> : (
            <>
              <div className="gwfind">
                <SearchBox label={t('gateway.check.search')} placeholder={t('gateway.check.search')} value={q} onChange={setQ} />
                <Option label={t('gateway.check.all', { count: names.length })} checked={all} some={names.some((n) => picked.includes(n))} disabled={!names.length} onChange={toggleAll} />
              </div>
              {!names.length ? <Empty>{t('gateway.check.noMatch')}</Empty> : (
                <div className="gwfound">
                  {matches.slice(0, SHOWN).map((m) => (
                    <Option key={m.name} label={m.name} checked={picked.includes(m.name)} onChange={(on) => setPicked((l) => (on ? [...l, m.name] : l.filter((n) => n !== m.name)))}>
                      <span className="gwmono">{m.name}</span><span className="m">{line(m)}</span>
                    </Option>
                  ))}
                  {matches.length > SHOWN && <p className="m">{t('gateway.check.more', { count: matches.length - SHOWN })}</p>}
                </div>
              )}
              {result.models.some((m) => m.reference) && <p className="m">{t('gateway.check.referenceNote')}</p>}
              <Wrong id="check-many" text={picked.length > MOST ? t('gateway.check.tooMany', { count: MOST }) : undefined} />
            </>
          )}
          <div className="row end gwfoot">
            <Button type="button" className="btn" onClick={again}>{t('gateway.check.again')}</Button>
            {result.models.length > 0 && <Button type="button" className="primary" disabled={busy || !can || picked.length > MOST || (!picked.length && !had.length)} onClick={() => { void save() }}>{t('gateway.check.save', { count: picked.length })}</Button>}
          </div>
        </>
      )}
    </Modal>
  )
}
