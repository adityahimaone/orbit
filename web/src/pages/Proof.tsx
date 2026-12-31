import { useState } from 'react'
import { send } from '../actions'
import type { PageProps } from '../App'
import { age, dateTime } from '../format'
import { t } from '../i18n'
import { useLive } from '../live'
import { groups, type Proof, type ProofCheck, type Proofs } from '../proof'
import { Button } from '../ui/button'
import { Card, Empty, Load, PageHeader, Segmented, Status } from '../ui/kit'
import { NavLink } from '../ui/link'

const proven = (p?: Proof) => !!p?.ok
/** What needs the owner comes first: failed, then never tried, then what works. */
const order = (p?: Proof) => (!p ? 1 : p.ok ? 2 : 0)

function Item({ check, proof, now, go }: { check: ProofCheck; proof?: Proof; now: number } & Pick<PageProps, 'go'>) {
  const name = t(`proof.checks.${check.id}.name` as 'proof.checks.tailscale.name')
  const mark = (ok: boolean | null) => send(`/api/m/proof/marks/${check.id}`, 'PUT', { ok }, t('proof.saved'))
  const state = !proof ? (check.manual ? 'untried' : 'never') : !proof.ok ? 'failed' : check.manual ? 'confirmed' : 'worked'
  return (
    <li>
      <div>
        <p><Status s={!proof ? 'unknown' : proof.ok ? 'ok' : 'danger'} label={name} /></p>
        <p className="m">
          {proof ? <>{t(`proof.state.${state}`)} <time dateTime={new Date(proof.at * 1000).toISOString()}>{dateTime(proof.at)}</time> ({age(proof.at, now)})</> : t(`proof.state.${state}`)}
        </p>
        {!proven(proof) && <p className="m">{t(`proof.checks.${check.id}.how` as 'proof.checks.tailscale.how')}</p>}
      </div>
      <div className="row">
        {check.manual && (
          <>
            {!proven(proof) && <Button type="button" className="btn small" aria-label={t('proof.workedOf', { name })} onClick={() => mark(true)}>{t('proof.worked')}</Button>}
            {proof?.ok !== false && <Button type="button" className="btn small" aria-label={t('proof.failedOf', { name })} onClick={() => mark(false)}>{t('proof.failed')}</Button>}
            {proof && <Button type="button" className="btn small" aria-label={t('proof.clearOf', { name })} onClick={() => mark(null)}>{t('proof.clear')}</Button>}
          </>
        )}
        <NavLink className="aslink btn small" go={go} to={check.href} aria-label={t('proof.openOf', { name })}>{t('proof.open')}</NavLink>
      </div>
    </li>
  )
}

export default function ProofPage({ go }: PageProps) {
  const q = useLive<Proofs>('/api/m/proof/list')
  const [show, setShow] = useState<'all' | 'open'>('all')
  const now = Date.now()
  return (
    <>
      <PageHeader title={t('proof.title')} lead={t('proof.lead')}>
        <Segmented label={t('proof.show')} value={show} onChange={setShow} options={[['all', t('proof.all')], ['open', t('proof.open_only')]]} />
      </PageHeader>
      <Load q={q} rows={8}>
        {({ items }) => {
          const by = new Map(items.map((i) => [i.id, i]))
          const shown = groups
            .map((g) => ({ ...g, rows: g.checks.filter((c) => show === 'all' || !proven(by.get(c.id))).sort((a, b) => order(by.get(a.id)) - order(by.get(b.id))) }))
            .filter((g) => g.rows.length)
          return (
            <>
              {!shown.length && <Card><Empty>{t('proof.done')}</Empty></Card>}
              {shown.map((g) => (
                <Card key={g.id} title={t(`proof.groups.${g.id}`)} note={t('proof.count', { done: g.checks.filter((c) => proven(by.get(c.id))).length, total: g.checks.length })}>
                  <ul className="list">
                    {g.rows.map((c) => <Item key={c.id} check={c} proof={by.get(c.id)} now={now} go={go} />)}
                  </ul>
                </Card>
              ))}
            </>
          )
        }}
      </Load>
    </>
  )
}
