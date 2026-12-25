import { useEffect, useState } from 'react'
import { certDays, date, dateTime } from '../format'
import { netWords, t } from '../i18n'
import { useLive } from '../live'
import type { Cloudflare as Data } from '../types'
import { Brand } from '../ui/brand'
import { Card, Empty, Load, PageHeader, Sources, Status } from '../ui/kit'
import { ExtLink } from '../ui/link'
import { Dial, markColor, Rows } from '../ui/plot'

export default function Cloudflare() {
  const q = useLive<Data>('/api/m/cloudflare/list')
  const [, setWords] = useState(0)
  useEffect(() => { void netWords().then(() => setWords((n) => n + 1)) }, [])
  const now = Date.now()
  return (
    <>
      <PageHeader title={<><Brand app="cloudflare" />{t('cloudflare.title')}</>} lead={t('cloudflare.lead')} />
      <Load q={q} rows={6}>
        {({ account, hosts, sources, cert_notice }) => {
          const notice = cert_notice ?? 14
          const tone = (days: number) => (days < 3 ? 'danger' as const : days < notice ? 'warn' as const : undefined)
          const certs = hosts
            .map((h) => ({ name: h.name, days: certDays(h.cert_expires, now) }))
            .filter((c): c is { name: string; days: number } => c.days !== null)
            .sort((a, b) => a.days - b.days)
          const soonest = certs[0]
          // Cloudflare's certificates last 90 days at most, so that is a full bar.
          const full = 90
          const left = (days: number) => (days < 0 ? t('hub.overdue', { count: -days }) : t('hub.days', { count: days }))

          return (
            <>
              <Sources sources={sources} now={now} />
              {soonest && (
                <Card title={t('net.viz.cfOverview')}>
                  <div className="pageviz">
                    <div className="pageviz-grid withdial">
                      <div className="pageviz-pane">
                        <Dial max={260} text={left(soonest.days)} bad={tone(soonest.days) === 'danger'} value={(soonest.days / full) * 100} marks={[(3 / full) * 100, (notice / full) * 100]} color={markColor[tone(soonest.days) ?? 'ok']} label={t('net.viz.cfTlsGauge', { days: soonest.days })} />
                        <p className="dialtext"><span className="m">{soonest.name}</span></p>
                      </div>
                      <div className="pageviz-pane">
                        <p className="m">{t('net.viz.tlsRunway')}</p>
                        <Rows rows={certs.map((c) => ({ id: c.name, name: c.name, value: Math.max(0, c.days), text: left(c.days), mark: tone(c.days) }))} max={Math.max(full, ...certs.map((c) => c.days))} label={t('net.viz.cfCerts', { count: certs.length })} mode="flow" limit={10} />
                      </div>
                    </div>
                  </div>
                </Card>
              )}
              <Card title={t('cloudflare.sites')} note={t('cloudflare.sitesNote')}>
                {!hosts.length && <Empty>{t('cloudflare.empty')}</Empty>}
                <div className="tiles">
                  {hosts.map((h) => {
                    const days = certDays(h.cert_expires, now)
                    const down = !h.status || h.status >= 500
                    return (
                      <ExtLink key={h.name} className="tile" href={`https://${h.name}`}>
                        <strong>{h.name}</strong>
                        <Status s={down ? 'danger' : 'ok'} label={h.status ? `HTTP ${h.status}` : t('cloudflare.noAnswer')} />
                        <Status s={days === null ? 'unknown' : days < 3 ? 'danger' : days < notice ? 'warn' : 'ok'} label={days === null ? t('cloudflare.certUnknown') : t('cloudflare.cert', { count: days })} />
                      </ExtLink>
                    )
                  })}
                </div>
              </Card>
              {account && (
                <div className="cols">
                  <Card title={t('cloudflare.workers')} note={t('cloudflare.workersNote')}>
                    <ul className="list">
                      {account.workers.map((w) => <li key={w.name}><span>{w.name}</span><span className="m">{w.deployed_at ? dateTime(w.deployed_at) : '—'}</span></li>)}
                    </ul>
                  </Card>
                  <Card title={t('cloudflare.account')}>
                    <dl>
                      <dt>{t('cloudflare.zones')}</dt><dd>{account.zones.map((z) => `${z.name} (${z.status})`).join(', ') || '—'}</dd>
                      <dt>{t('cloudflare.buckets')}</dt><dd>{account.buckets.join(', ') || '—'}</dd>
                      <dt>{t('cloudflare.tokenExpiry')}</dt><dd>{account.token_expires_on ? date(account.token_expires_on) : t('cloudflare.tokenNoExpiry')}</dd>
                    </dl>
                  </Card>
                </div>
              )}
            </>
          )
        }}
      </Load>
    </>
  )
}
