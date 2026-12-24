import type { CSSProperties } from 'react'
import { moduleName, rank, type Mark } from '../format'
import { t } from '../i18n'
import { Button } from '../ui/button'
import { Card } from '../ui/kit'

/** Everything Orbit watches as one row of bars, worst first in each module. A module is also the filter of the page. */
export function Surface({ lines, view, onView }: { lines: { name: string; module: string; mark: Mark }[]; view: string; onView: (v: string) => void }) {
  const groups = [...new Set(lines.map((l) => l.module))].map((id) => ({ id, items: lines.filter((l) => l.module === id).sort((a, b) => rank[a.mark] - rank[b.mark]) }))
  if (!groups.length) return null
  let k = 0
  return (
    <Card title={t('hub.surface')} note={t('hub.surfaceNote')} actions={view !== 'all' && <Button type="button" className="btn small" onClick={() => onView('all')}>{t('hub.showAll')}</Button>}>
      <div className="surface" role="group" aria-label={t('hub.view')}>
        {groups.map(({ id, items }) => {
          const ok = items.filter((i) => i.mark === 'ok').length
          return (
            <Button key={id} type="button" aria-pressed={view === id} aria-label={`${moduleName(id)}: ${t('hub.surfaceOf', { ok, total: items.length })}`} style={{ '--n': items.length } as CSSProperties} onClick={() => onView(view === id ? 'all' : id)}>
              <span className="surfacehead">{moduleName(id)}<strong>{ok}/{items.length}</strong></span>
              <span className="ticks">{items.map((i) => <i key={i.name} className={i.mark} style={{ '--k': k++ } as CSSProperties} />)}</span>
            </Button>
          )
        })}
      </div>
      <p className="legend">
        {(['ok', 'warn', 'danger', 'unknown'] as const).map((m) => <span key={m}><i style={{ background: { ok: 'var(--act)', warn: 'var(--wrn)', danger: 'var(--dng)', unknown: 'var(--line2)' }[m] }} />{t(`status.${m}`)}</span>)}
      </p>
    </Card>
  )
}
