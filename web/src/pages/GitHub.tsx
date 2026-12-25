import { useEffect, useState } from 'react'
import { age, number, sourceError } from '../format'
import { skillsWords, t } from '../i18n'
import { useLive } from '../live'
import type { GitHub as Data, Repo } from '../types'
import { Brand } from '../ui/brand'
import { Card, Empty, Load, PageHeader, Sources, Status } from '../ui/kit'
import { ExtLink } from '../ui/link'
import * as Table from '../ui/table'
import { Dial, Legend, markColor, type Row, type RowPart, Rows, Segments } from '../ui/plot'

/** The minutes a month that GitHub gives for free with private repositories. */
const FREE_MINUTES = 2000

function GitHubSummary({ repos, prs, minutes }: { repos: Repo[]; prs: { repo: string; title: string; url: string }[]; minutes: number | null }) {
  const count = (f: (r: Repo) => boolean) => repos.filter(f).length
  const ci: RowPart[] = [
    { id: 'failed', name: t('github.failed'), value: count((r) => r.ci === 'failure'), color: 'var(--dng)', mark: 'danger' },
    { id: 'passed', name: t('github.passed'), value: count((r) => r.ci === 'success'), color: 'var(--g1)' },
    { id: 'other', name: t('skills.viz.ciOther'), value: count((r) => r.ci !== 'failure' && r.ci !== 'success'), color: 'var(--ch-muted)' },
  ]
  const work = (alerts: number, open: number): RowPart[] => [
    { id: 'alerts', name: t('skills.viz.alerts'), value: alerts, color: 'var(--wrn)', mark: 'warn' },
    { id: 'prs', name: t('skills.viz.openPrs'), value: open, color: 'var(--g1)' },
  ]
  const activity = repos
    .map((r) => ({ name: r.name, alerts: r.alerts ?? 0, open: prs.filter((p) => p.repo === r.name).length }))
    .filter((r) => r.alerts || r.open)
    .sort((a, b) => b.alerts + b.open - a.alerts - a.open)
    .map((r): Row => ({ id: r.name, name: r.name, text: number(r.alerts + r.open), parts: work(r.alerts, r.open) }))

  if (!repos.length && minutes == null) return null

  const used = ((minutes ?? 0) / FREE_MINUTES) * 100
  const tone = used >= 85 ? 'danger' : used >= 60 ? 'warn' : 'ok'

  return (
    <Card title={t('skills.viz.githubTitle')} note={t('skills.viz.githubNote', { repos: number(repos.length), prs: number(prs.length) })}>
      <div className="pageviz">
        <div className="pageviz-grid">
          {repos.length > 0 && (
            <div className="pageviz-pane">
              <p className="m">{t('skills.viz.ciHealth')}</p>
              <Segments parts={ci} label={t('skills.viz.ciHealthAria', { count: repos.length })} />
            </div>
          )}
          {activity.length > 0 && (
            <div className="pageviz-pane">
              <p className="m">{t('skills.viz.repoActivity')}</p>
              <Rows rows={activity} label={t('skills.viz.repoActivityAria')} mode="flow" limit={8} />
              <Legend parts={work(0, 0)} values={false} />
            </div>
          )}
          {minutes != null && (
            <div className="pageviz-pane">
              <p className="m">{t('skills.viz.actionsTitle')}</p>
              <Dial
                max={260} value={used} marks={[60, 85]} color={markColor[tone]} bad={tone === 'danger'}
                text={number(Math.round(minutes))}
                sub={minutes > FREE_MINUTES
                  ? t('skills.viz.actionsOver', { n: number(Math.round(minutes) - FREE_MINUTES), limit: number(FREE_MINUTES) })
                  : t('skills.viz.actionsOf', { limit: number(FREE_MINUTES) })}
                label={t('skills.viz.actionsAria', { n: number(Math.round(minutes)) })}
              />
            </div>
          )}
        </div>
      </div>
    </Card>
  )
}

export default function GitHub() {
  const q = useLive<Data>('/api/m/github/list')
  const [, setReady] = useState(0)
  useEffect(() => {
    void skillsWords().then(() => setReady((n) => n + 1))
  }, [])
  return (
    <>
      <PageHeader title={<><Brand app="github" />{t('github.title')}</>} lead={t('github.lead')} />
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
              <>
                <GitHubSummary repos={data.repos} prs={data.prs} minutes={actions?.minutes ?? null} />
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
              </>
            )}
          </>
        )}
      </Load>
    </>
  )
}
