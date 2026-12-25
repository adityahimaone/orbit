import { Meter, MeterIndicator, MeterTrack } from '@ui-sdk/react/meter'
import { useEffect, useState, type FormEvent } from 'react'
import { send } from '../actions'
import type { PageProps } from '../App'
import { plan, progress, trend, type Metric } from '../care'
import { age, dateTime, number } from '../format'
import { locale, netWords, t } from '../i18n'
import { useLive } from '../live'
import { Copy } from '../parts/Copy'
import Generator from '../parts/Generator'
import { Rotations } from '../parts/Rotations'
import { vaultTotals } from '../parts/summaries'
import type { Vault as Data } from '../types'
import { Brand } from '../ui/brand'
import { Button } from '../ui/button'
import { Check } from '../ui/checkbox'
import { TextField } from '../ui/form'
import { Card, Empty, Load, Modal, PageHeader, Sources, Status } from '../ui/kit'
import * as Table from '../ui/table'
import { Sparkline } from '../ui/plot'
import { ThresholdAreaChart } from '../ui/viz'

const LEAKS_COMMAND = 'orbit-link vault --leaks'
const rows: { key: Metric; bad: 'danger' | 'warn' }[] = [
  { key: 'leaked', bad: 'danger' }, { key: 'reused', bad: 'warn' }, { key: 'weak', bad: 'warn' }, { key: 'old', bad: 'warn' }, { key: 'plain_http', bad: 'warn' }, { key: 'no_totp', bad: 'warn' },
]
const signed = (n: number) => (n > 0 ? `+${number(n)}` : number(n))

function Target({ metric, value, onClose }: { metric: Metric; value: number; onClose: () => void }) {
  const [form, setForm] = useState(String(value))
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (await send(`/api/m/vault/targets/${metric}`, 'PUT', { value: Number(form) })) onClose()
  }
  return (
    <Modal title={t('vault.targetTitle', { name: t(`vault.${metric}`) })} onClose={onClose}>
      <form onSubmit={submit}>
        <TextField label={t('vault.target')} type="number" min={0} max={100000} step={1} value={form} onChange={setForm} required autoFocus />
        <div className="row end"><Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" className="primary" disabled={!/^\d{1,6}$/.test(form)}>{t('common.save')}</Button></div>
      </form>
    </Modal>
  )
}

function Health({ data, fresh }: { data: Data; fresh: boolean }) {
  const [editing, setEditing] = useState<Metric | null>(null)
  const last = data.checks.at(-1)!
  const totals = vaultTotals(data.checks)
  const formatDate = (d: Record<string, unknown>) =>
    d.date instanceof Date ? d.date.toLocaleDateString(locale(), { day: 'numeric', month: 'short' }) : ''

  return (
    <Card title={t('vault.logins', { count: last.total })} note={t('vault.counted', { date: dateTime(last.at), age: age(last.at, Date.now()) })}>
      {totals.length >= 2 && (
        <div className="pageviz">
          <p className="m">{t('widget.vaultTrend')}</p>
          <ThresholdAreaChart
            data={totals}
            series={[{ key: 'value', name: t('widget.vaultIssuesWord'), color: 'var(--g1)' }]}
            formatValue={number}
            formatX={formatDate}
            height={190}
            label={t('net.viz.vaultRiskTrend', { count: totals.length })}
          />
        </div>
      )}
      <Table.Table label={t('vault.logins', { count: last.total })}>
        <Table.Head columns={[t('vault.colWhat'), { text: t('vault.colCount'), num: true }, { text: t('vault.colChange'), num: true }, t('vault.colTrend'), t('vault.target')]} />
        <Table.Body>
          {rows.map(({ key, bad }) => {
            const { points, at, now, change } = trend(data.checks, key)
            // The last look for leaks may be older than the 60 checks listed.
            const n = key === 'leaked' ? data.leaks?.value ?? null : now
            const seen = key === 'leaked' ? data.leaks?.at ?? null : at
            const target = data.targets[key] ?? 0
            const done = progress(data.first[key] ?? null, n, target)
            const ticked = key !== 'old' ? data.steps[key] : undefined
            return (
              <Table.Row key={key}>
                <Table.RowHead>
                  <Status s={!fresh || n === null ? 'unknown' : n ? bad : 'ok'} label={t(`vault.${key}`)} />
                  <p className="m wrap">{t(`vault.${key}Note`)}</p>
                  {ticked && <p className="m wrap">{t('vault.ticked', { date: dateTime(ticked.done_at) })}</p>}
                </Table.RowHead>
                <Table.Cell className="num">{n === null ? t('vault.notChecked') : number(n)}{seen !== null && seen !== last.at && <p className="m">{t('vault.asOf', { date: dateTime(seen) })}</p>}</Table.Cell>
                <Table.Cell className="num">{change === null ? '—' : signed(change)}</Table.Cell>
                <Table.Cell>
                  {points.length >= 2 ? (
                    <div className="rowspark">
                      <Sparkline values={points.map(([, v]) => v)} color="var(--g1)" label={t('vault.trend', { name: t(`vault.${key}`), count: points.length })} />
                    </div>
                  ) : (
                    <span className="m">—</span>
                  )}
                </Table.Cell>
                <Table.Cell className="goal">
                  <Button type="button" className="btn small" aria-label={t('vault.targetTitle', { name: t(`vault.${key}`) })} onClick={() => setEditing(key)}>{number(target)}</Button>
                  {done !== null && (
                    <>
                      <Meter className="meter" value={done} aria-label={t('vault.progressOf', { name: t(`vault.${key}`) })}><MeterTrack><MeterIndicator /></MeterTrack></Meter>
                      <span className="m">{done}%</span>
                    </>
                  )}
                </Table.Cell>
              </Table.Row>
            )
          })}
        </Table.Body>
      </Table.Table>
      {editing && <Target metric={editing} value={data.targets[editing] ?? 0} onClose={() => setEditing(null)} />}
    </Card>
  )
}

/** Steps in the order to work through them. Orbit does not know which items they mean. */
function Fixes({ data }: { data: Data }) {
  const steps = plan(data.checks, data.steps)
  const done = steps.filter((s) => s.done).length
  return (
    <Card title={t('vault.fix')} note={t('vault.fixDone', { done, count: steps.length })}>
      <ol className="list">
        {steps.map(({ step, now, tick, clear, still, done }) => (
          <li key={step} className="fix">
            <Check label={t(`vault.steps.${step}.title`)} checked={done} disabled={clear} onChange={(on) => { send(`/api/m/vault/steps/${step}`, 'PUT', { done: on }) }} />
            <div>
              <strong>{t(`vault.steps.${step}.title`)}</strong>
              <p className="m">{t(`vault.steps.${step}.how`)}</p>
              <p className="m">
                {now === null ? t('vault.notChecked') : clear ? t('vault.cleared') : t('vault.left', { count: now })}
                {tick && !clear && ` · ${t('vault.ticked', { date: dateTime(tick.done_at) })}${tick.count_then === null ? '' : ` ${t('vault.then', { count: tick.count_then })}`}`}
              </p>
              {still && <p className="m warnink">{t('vault.still', { count: now! })}</p>}
            </div>
          </li>
        ))}
      </ol>
    </Card>
  )
}

/** Numbers that the owner's own computer counted in Bitwarden. Orbit can not open the vault. */
export default function Vault(_: PageProps) {
  const q = useLive<Data>('/api/m/vault/list')
  const [, setWords] = useState(0)
  useEffect(() => { void netWords().then(() => setWords((n) => n + 1)) }, [])
  return (
    <>
      <PageHeader title={<><Brand app="bitwarden" />{t('nav.vault')}</>} lead={t('vault.lead')} />
      <Load q={q}>
        {(data) => {
          const { checks, sources, leaks } = data
          const last = checks.at(-1)
          const fresh = !q.error && sources[0]?.state === 'live'
          const leakDays = leaks ? Math.floor((Date.now() / 1000 - leaks.at) / 86400) : null
          return (
            <>
              {!!sources.length && <Sources sources={sources} now={Date.now()} />}
              {last && (leakDays === null || leakDays > 30) && (
                <Card title={t('vault.leakTitle')} note={leakDays === null ? t('attention.vault_leaks_never') : t('attention.vault_leaks_old', { count: leakDays })}>
                  <div className="pad">
                    <Copy text={LEAKS_COMMAND} label={t('vault.terminal')} />
                    <p className="m">{t('vault.leakHow')}</p>
                  </div>
                </Card>
              )}
              {last && <Health data={data} fresh={fresh} />}
              {last && <Fixes data={data} />}
              <Rotations items={data.rotations} />
              <Card title={t(last ? 'vault.again' : 'vault.start')} note={t('vault.how')}>
                {!last && <Empty>{t('vault.empty')}</Empty>}
                <div className="pad">
                  <Copy text={t('vault.command')} label={t('vault.terminal')} />
                  <p className="m">{t('vault.privacy')}</p>
                </div>
              </Card>
            </>
          )
        }}
      </Load>
      {/* Outside Load: it needs nothing from the server, so it works when Orbit can not be reached. */}
      <Generator />
    </>
  )
}
