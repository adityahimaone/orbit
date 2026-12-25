import { age, number, sourceError } from '../format'
import { t } from '../i18n'
import { useLive } from '../live'
import type { GitHub as Data } from '../types'
import { Card, Empty, Load, PageHeader, Sources, Status } from '../ui/kit'
import { ExtLink } from '../ui/link'
import * as Table from '../ui/table'

export default function GitHub() {
  const q = useLive<Data>('/api/m/github/list')
  return (
    <>
      <PageHeader title={t('github.title')} lead={t('github.lead')} />
      <Load q={q} rows={6}>
        {({ data, sources, actions }) => (
          <>
            <Sources sources={sources} now={Date.now()} />
            {actions?.error && (
              <p className="banner" role="status">
                {t('github.billing', { age: age(actions.tried_at, Date.now()), error: sourceError(actions.error) })}
                {actions.error === 'status 403' && ` ${t('github.billingFix')}`}
              </p>
            )}
            {actions?.minutes != null && <p className="m">{t('github.minutes', { n: number(Math.round(actions.minutes)) })}</p>}
            {!data ? <Empty>{t('github.empty')}</Empty> : (
              <div className="cols">
                <Card title={t('github.prs')} note={t('github.prCount', { count: data.prs.length })}>
                  {!data.prs.length && <Empty>{t('github.noPrs')}</Empty>}
                  <ul className="list">
                    {data.prs.map((p) => <li key={p.url}><ExtLink href={p.url}>{p.title}</ExtLink><span className="m">{p.repo}</span></li>)}
                  </ul>
                </Card>
                <Card title={t('github.repos')}>
                  <Table.Table label={t('github.repos')}>
                    <Table.Head columns={[t('github.colRepo'), t('github.colCi'), { text: t('github.colFindings'), num: true }]} />
                    <Table.Body>
                      {[...data.repos].sort((a, b) => Number(b.ci === 'failure') - Number(a.ci === 'failure') || (b.alerts ?? 0) - (a.alerts ?? 0)).map((r) => (
                        <Table.Row key={r.name} className={r.ci === 'failure' ? 'failing' : undefined}>
                          <Table.RowHead><ExtLink href={r.url}>{r.name}</ExtLink></Table.RowHead>
                          <Table.Cell><Status s={r.ci === 'failure' ? 'danger' : r.ci === 'success' ? 'ok' : 'unknown'} label={r.ci === 'success' ? t('github.passed') : r.ci === 'failure' ? t('github.failed') : r.ci ?? t('github.noCi')} /></Table.Cell>
                          <Table.Cell className="num">{r.alerts === null ? <span className="m">{t('status.unknown')}</span> : number(r.alerts)}</Table.Cell>
                        </Table.Row>
                      ))}
                    </Table.Body>
                  </Table.Table>
                </Card>
              </div>
            )}
          </>
        )}
      </Load>
    </>
  )
}
