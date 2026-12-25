import { useState } from 'react'
import { send } from '../actions'
import { attentionDetail, attentionTitle, dateTime, itemPath, moduleName, type Mark } from '../format'
import { t, tx } from '../i18n'
import { useLive } from '../live'
import type { NoticeCategory, NoticeView } from '../types'
import { Button } from '../ui/button'
import { Empty, Load, Segmented, Status } from '../ui/kit'
import { NavLink } from '../ui/link'
import { SidePanel } from '../ui/sheet'

const TABS: ('all' | NoticeCategory)[] = ['all', 'security', 'system', 'email', 'data', 'agents']
const MARK: Record<string, Mark> = { danger: 'danger', warn: 'warn', info: 'unknown', resolved: 'ok' }
const source = (module: string) => (module === 'core' ? 'Orbit' : moduleName(module))
const titled = (level: string, code: string, params: Record<string, string | number>) => {
  if (level === 'resolved') return t('bell.resolved', { title: attentionTitle(code, params) })
  const p = typeof params.name === 'string' ? { ...params, name: params.name.replace(/^gmail:/, 'Gmail ') } : params
  return tx(`bell.code.${code}`, code, p)
}

export default function Bell({ go, close }: { go: (to: string) => void; close: () => void }) {
  const q = useLive<NoticeView>('/api/notices')
  const [tab, setTab] = useState<(typeof TABS)[number]>('all')
  const open = (to: string) => { close(); go(to) }
  const mine = <T extends { category: NoticeCategory }>(rows: T[]) => rows.filter((r) => tab === 'all' || r.category === tab)
  const mute = (module: string, code: string, on: boolean) => send('/api/notices/mute', 'POST', { module, code, on })
  return (
    <SidePanel title={t('nav.notices')} onClose={close}>
      <div className="pad bell">
        <Segmented label={t('bell.category')} value={tab} onChange={setTab} options={TABS.map((c) => [c, t(`bell.tab.${c}`)] as const)} />
        <div className="row">
          <Button type="button" className="btn small" onClick={() => send('/api/notices/read', 'POST', {}, t('bell.allRead'))}>{t('bell.markAll')}</Button>
          <NavLink className="btn small" to="/settings/notifications/bell" go={open}>{t('bell.settings')}</NavLink>
        </div>
        <Load q={q}>
          {(d) => (
            <>
              <h3>{t('bell.open')}</h3>
              {!mine(d.open).length && <Empty>{t('bell.fine')}</Empty>}
              <ul className="list">
                {mine(d.open).map((i) => (
                  <li key={i.key} className={i.unread ? 'new' : undefined}>
                    <div>
                      <Status s={i.severity} label={attentionTitle(i.code, i.params)} />
                      <p className="m">{source(i.module)} · {dateTime(i.at)} {attentionDetail(i)}</p>
                    </div>
                    <div className="row">
                      <NavLink className="btn small" to={itemPath(i)} go={open}>{t('bell.openPage')}</NavLink>
                      <Button type="button" className="btn small" onClick={() => send(`/api/attention/${encodeURIComponent(i.key)}/snooze`, 'POST')}>{t('bell.snooze')}</Button>
                      <Button type="button" className="btn small" onClick={() => mute(i.module, i.code, true)}>{t('bell.mute')}</Button>
                    </div>
                  </li>
                ))}
              </ul>
              <h3>{t('bell.happened')}</h3>
              {!mine(d.notices).length && <Empty>{t('bell.quiet')}</Empty>}
              <ul className="list">
                {mine(d.notices).map((n) => (
                  <li key={n.id} className={n.unread ? 'new' : undefined}>
                    <div>
                      <Status s={MARK[n.level] ?? 'unknown'} label={titled(n.level, n.code, n.params)} />
                      <p className="m">{source(n.module)} · {dateTime(n.at)}{n.times > 1 && ` · ${t('bell.times', { count: n.times })}`}{n.unread && ` · ${t('bell.new')}`}</p>
                    </div>
                    <div className="row">
                      <NavLink className="btn small" to={n.href} go={(to) => { if (n.unread) void send('/api/notices/read', 'POST', { id: n.id }); open(to) }}>{t('bell.openPage')}</NavLink>
                      {n.unread && <Button type="button" className="btn small" onClick={() => send('/api/notices/read', 'POST', { id: n.id })}>{t('bell.markRead')}</Button>}
                      <Button type="button" className="btn small" onClick={() => mute(n.module, n.code, true)}>{t('bell.mute')}</Button>
                    </div>
                  </li>
                ))}
              </ul>
              {d.muted.length > 0 && (
                <>
                  <h3>{t('bell.muted')}</h3>
                  <ul className="list">
                    {d.muted.map((m) => {
                      const [module, code] = m.split('/')
                      return (
                        <li key={m}>
                          <span>{source(module)}: {tx(`bell.kind.${code}`, code.replaceAll('_', ' '))}</span>
                          <Button type="button" className="btn small" onClick={() => mute(module, code, false)}>{t('bell.unmute')}</Button>
                        </li>
                      )
                    })}
                  </ul>
                </>
              )}
            </>
          )}
        </Load>
      </div>
    </SidePanel>
  )
}
