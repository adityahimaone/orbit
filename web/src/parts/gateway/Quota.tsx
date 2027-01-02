// What is left: money at the providers, budgets of the keys, and what rests.
import { dateTime, type SourceState } from '../../format'
import { locale, t } from '../../i18n'
import { presetOf } from '../../gateway-catalog'
import { Card, Sources, Status } from '../../ui/kit'
import { NavLink } from '../../ui/link'
import type { Gateway } from './change'
import { ProviderMark } from './mark'
import { money } from './money'

const LOW = 0.8

export function Quota({ snapshot, now, live, source, go }: Gateway & { source: SourceState; go: (to: string) => void }) {
  // An old report can not say what is left now.
  const balances = live ? snapshot.balances ?? [] : []
  const resting = live ? snapshot.cooling.filter((c) => c.until > now) : []
  const budgets = live ? snapshot.agent_keys.filter((k) => k.daily_budget_usd > 0) : []
  const mark = (name: string) => {
    const p = snapshot.providers.find((x) => x.name === name)
    return <ProviderMark preset={p && presetOf(p)?.id} name={name} size={20} />
  }
  return (
    <>
      <Sources sources={[source]} now={now} />
      <Card title={t('gateway.quota.resting')} note={resting.length ? t('gateway.quota.restingNote') : undefined}>
        {!resting.length ? <p className="pad m">{t('gateway.quota.noResting')}</p> : (
          <ul className="list gwcombos">
            {resting.map((c) => (
              <li key={`${c.provider}|${c.key}|${c.model}`}>
                {mark(c.provider)}
                <div>
                  <p><strong>{c.provider}</strong> <span className="m">{[c.key, c.model].filter(Boolean).join(' · ')}</span></p>
                  <p className="m">{t('gateway.until', { time: dateTime(c.until) })}</p>
                </div>
                <Status s="warn" label={t(`gateway.reason.${c.reason.replaceAll(' ', '_') as 'key_rejected'}`)} />
              </li>
            ))}
          </ul>
        )}
      </Card>
      <div className="gwhalves">
        <Card title={t('gateway.quota.budgets')}>
          {!budgets.length ? <p className="pad m">{t('gateway.quota.noBudgets')} <NavLink to="/gateway" go={go}>{t('gateway.quota.setBudget')}</NavLink></p> : (
            <ul className="list">
              {budgets.map((k) => {
                const share = Math.min(k.spent_today_usd / k.daily_budget_usd, 1)
                return (
                  <li key={k.name}>
                    <div>
                      <p className="gwspread"><strong>{k.name}</strong><span className="m num">{t('gateway.spent', { spent: money(k.spent_today_usd), budget: money(k.daily_budget_usd) })}</span></p>
                      <div className={share >= LOW ? 'gwmeter low' : 'gwmeter'} role="meter" aria-label={k.name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)}><i style={{ transform: `scaleX(${share})` }} /></div>
                      {share >= 1 && <p className="m">{t('gateway.over')}</p>}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </Card>
        <Card title={t('gateway.quota.balances')}>
          {!balances.length ? <p className="pad m">{t('gateway.quota.noBalance')}</p> : (
            <ul className="list gwcombos">
              {balances.map((b) => (
                <li key={`${b.provider}|${b.key}|${b.currency}`}>
                  {mark(b.provider)}
                  <div><p><strong>{b.provider}</strong></p><p className="m">{b.key}</p></div>
                  <strong className="num">{new Intl.NumberFormat(locale(), { style: 'currency', currency: b.currency }).format(b.remaining)}</strong>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  )
}
