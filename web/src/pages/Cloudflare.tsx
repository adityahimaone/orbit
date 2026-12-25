import { certDays, date, dateTime } from '../format'
import { t } from '../i18n'
import { useLive } from '../live'
import type { Cloudflare as Data } from '../types'
import { Card, Empty, Load, PageHeader, Sources, Status } from '../ui/kit'
import { ExtLink } from '../ui/link'

export default function Cloudflare() {
  const q = useLive<Data>('/api/m/cloudflare/list')
  const now = Date.now()
  return (
    <>
      <PageHeader title={t('cloudflare.title')} lead={t('cloudflare.lead')} />
      <Load q={q} rows={6}>
        {({ account, hosts, sources }) => (
          <>
            <Sources sources={sources} now={now} />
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
                      <Status s={days === null ? 'unknown' : days < 3 ? 'danger' : days < (q.data?.cert_notice ?? 14) ? 'warn' : 'ok'} label={days === null ? t('cloudflare.certUnknown') : t('cloudflare.cert', { count: days })} />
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
        )}
      </Load>
    </>
  )
}
