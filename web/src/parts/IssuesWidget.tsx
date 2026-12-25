import { useState } from 'react'
import { send } from '../actions'
import { attentionDetail, attentionTitle, itemPath, moduleName, number, type Item } from '../format'
import { t } from '../i18n'
import type { Snoozed } from '../types'
import { Button } from '../ui/button'
import { Dot, Empty, Status } from '../ui/kit'
import { shapeOf, useSize } from '../ui/plot'
import { Scroll } from '../ui/scroll'

type IssueFilter = 'all' | 'danger' | 'warn'
const itemPlace = (i: Item) => (i.code === 'agents_paused' ? t('nav.settings') : moduleName(i.module))

export function IssuesWidget({
  items,
  snoozed,
  go,
  snooze,
}: {
  items: Item[]
  snoozed: Snoozed[]
  go: (to: string) => void
  snooze: (key: string) => void
}) {
  const [box, size] = useSize<HTMLDivElement>()
  const shape = shapeOf(size)
  const [filter, setFilter] = useState<IssueFilter>('all')
  const [showSnoozed, setShowSnoozed] = useState(false)
  const urgent = items.filter((i) => i.severity === 'danger')
  const warns = items.filter((i) => i.severity !== 'danger')
  const filtered = filter === 'danger' ? urgent : filter === 'warn' ? warns : items
  const top = items[0]

  if (!items.length) {
    return (
      <div className="iclear" ref={box}>
        <span className="iclear-badge" aria-hidden="true"><Dot s="ok" /></span>
        <strong>{t('hub.issuesClearTitle')}</strong>
        <p className="m">{t('hub.attentionEmpty')}</p>
        {!!snoozed.length && (
          <Button type="button" className="link" onClick={() => setShowSnoozed(!showSnoozed)}>
            {t('hub.snoozedCount', { count: snoozed.length })}
          </Button>
        )}
        {showSnoozed && snoozed.map((s) => (
          <p key={s.key} className="m">
            <span>{attentionTitle(s.code, s.params)}</span>{' '}
            <Button type="button" className="link" onClick={() => send(`/api/attention/${encodeURIComponent(s.key)}/wake`, 'POST', undefined, t('hub.woken'))}>{t('hub.wake')}</Button>
          </p>
        ))}
      </div>
    )
  }

  // Small
  if (shape === 'small') {
    return (
      <div className="icompact" ref={box}>
        <div className="icompact-top">
          <strong className={`big${urgent.length ? ' bad' : ' soon'}`}>{number(items.length)}</strong>
          <span className="m">{urgent.length ? t('hub.issuesCriticalCount', { count: urgent.length }) : t('hub.issuesWarnCount', { count: warns.length })}</span>
        </div>
        <p className="icompact-title">
          <Dot s={top.severity} />
          <span>{attentionTitle(top.code, top.params)}</span>
        </p>
        <div className="row">
          <Button type="button" className="btn small" onClick={() => go(itemPath(top))}>
            {t('hub.open', { module: itemPlace(top) })}
          </Button>
        </div>
      </div>
    )
  }

  // Wide
  if (shape === 'wide') {
    const rest = items.slice(1)
    return (
      <div className="istrip" ref={box}>
        <div className={`ispot${top.severity === 'danger' ? '' : ' warn'}`}>
          <div className="ispot-head">
            <Status s={top.severity} />
            <span className="m">{itemPlace(top)}</span>
          </div>
          <strong className="ispot-title">{attentionTitle(top.code, top.params)}</strong>
          <p className="m ispot-detail">{attentionDetail(top)}</p>
          <div className="row">
            <Button type="button" className="btn small" onClick={() => go(itemPath(top))}>{t('hub.open', { module: itemPlace(top) })}</Button>
            <Button type="button" className="btn small" onClick={() => snooze(top.key)}>{t('hub.snooze')}</Button>
          </div>
        </div>
        {!!rest.length && (
          <div className="iqueue">
            <p className="m iqueue-label">{t('hub.issuesQueue', { count: rest.length })}</p>
            <Scroll label={t('widget.issues')} className="iqueue-scroll">
              <ul className="mini">
                {rest.map((it) => (
                  <li key={it.key} className="iqueue-item">
                    <Dot s={it.severity} />
                    <Button type="button" className="link" onClick={() => go(itemPath(it))}>{attentionTitle(it.code, it.params)}</Button>
                    <span className="m">{itemPlace(it)}</span>
                  </li>
                ))}
              </ul>
            </Scroll>
          </div>
        )}
      </div>
    )
  }

  // Large
  return (
    <div className="iboard" ref={box}>
      <div className="ifilters" role="group" aria-label={t('widget.issues')}>
        <Button type="button" className="ifilter" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
          {t('hub.issuesAll')} ({number(items.length)})
        </Button>
        <Button type="button" className="ifilter danger" aria-pressed={filter === 'danger'} onClick={() => setFilter('danger')}>
          {t('hub.issuesCritical')} ({number(urgent.length)})
        </Button>
        <Button type="button" className="ifilter warn" aria-pressed={filter === 'warn'} onClick={() => setFilter('warn')}>
          {t('hub.issuesWarning')} ({number(warns.length)})
        </Button>
      </div>
      <Scroll label={t('widget.issues')} className="iboard-scroll">
        {!filtered.length && <Empty>{t('hub.issuesFilterEmpty')}</Empty>}
        {filtered.map((it) => (
          <div className="irow" key={it.key}>
            <Dot s={it.severity} />
            <div className="irow-body">
              <strong>{attentionTitle(it.code, it.params)}</strong>
              <p className="m">{attentionDetail(it)}</p>
            </div>
            <div className="row irow-actions">
              <Button type="button" className="btn small" onClick={() => go(itemPath(it))}>{t('hub.open', { module: itemPlace(it) })}</Button>
              <Button type="button" className="btn small" onClick={() => snooze(it.key)}>{t('hub.snooze')}</Button>
            </div>
          </div>
        ))}
        {!!snoozed.length && (
          <div className="isnoozed">
            <Button type="button" className="link" aria-expanded={showSnoozed} onClick={() => setShowSnoozed(!showSnoozed)}>
              {t('hub.snoozedCount', { count: snoozed.length })}
            </Button>
            {showSnoozed && snoozed.map((s) => (
              <p key={s.key}>
                <span>{attentionTitle(s.code, s.params)}</span>
                <Button type="button" className="btn small" onClick={() => send(`/api/attention/${encodeURIComponent(s.key)}/wake`, 'POST', undefined, t('hub.woken'))}>
                  {t('hub.wake')}
                </Button>
              </p>
            ))}
          </div>
        )}
      </Scroll>
    </div>
  )
}
