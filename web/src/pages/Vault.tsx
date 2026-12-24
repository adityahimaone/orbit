import type { PageProps } from '../App'
import { age, dateTime, number } from '../format'
import { t, type Key } from '../i18n'
import { useLive } from '../live'
import { Copy } from '../parts/Copy'
import type { Vault as Data, VaultCheck } from '../types'
import { Card, Empty, Load, PageHeader, Sources, Spark, Status } from '../ui/kit'
import * as Table from '../ui/table'

type Count = Exclude<keyof VaultCheck, 'at' | 'total'>
const rows: { key: Count; bad: 'danger' | 'warn' }[] = [
  { key: 'leaked', bad: 'danger' }, { key: 'reused', bad: 'warn' }, { key: 'weak', bad: 'warn' }, { key: 'old', bad: 'warn' }, { key: 'plain_http', bad: 'warn' }, { key: 'no_totp', bad: 'warn' },
]

/** Numbers that the owner's own computer counted in Bitwarden. Orbit can not open the vault. */
export default function Vault(_: PageProps) {
  const q = useLive<Data>('/api/m/vault/list')
  return (
    <>
      <PageHeader title={t('nav.vault')} lead={t('vault.lead')} />
      <Load q={q}>
        {({ checks, sources }) => {
          const last = checks.at(-1)
          const before = checks.at(-2)
          const fresh = !q.error && sources[0]?.state === 'live'
          return (
            <>
              {!!sources.length && <Sources sources={sources} now={Date.now()} />}
              {last && (
                <Card title={t('vault.logins', { count: last.total })} note={t('vault.counted', { date: dateTime(last.at), age: age(last.at, Date.now()) })}>
                  <Table.Table label={t('vault.logins', { count: last.total })}>
                    <Table.Head columns={[t('vault.colWhat'), { text: t('vault.colCount'), num: true }, { text: t('vault.colChange'), num: true }, t('vault.colTrend')]} />
                    <Table.Body>
                      {rows.map(({ key, bad }) => {
                        const n = last[key], old = before?.[key]
                        const change = typeof n === 'number' && typeof old === 'number' ? n - old : null
                        const points = checks.flatMap((c): [number, number][] => (c[key] === null ? [] : [[c.at, c[key]]]))
                        return (
                          <Table.Row key={key}>
                            <Table.RowHead><Status s={!fresh || n === null ? 'unknown' : n ? bad : 'ok'} label={t(`vault.${key}` as Key)} /><p className="m wrap">{t(`vault.${key}Note` as Key)}</p></Table.RowHead>
                            <Table.Cell className="num">{n === null ? t('vault.notChecked') : number(n)}</Table.Cell>
                            <Table.Cell className="num">{change === null ? '—' : change > 0 ? `+${number(change)}` : number(change)}</Table.Cell>
                            <Table.Cell><Spark className="rowspark" points={points} label={t('vault.trend', { name: t(`vault.${key}` as Key), count: points.length })} /></Table.Cell>
                          </Table.Row>
                        )
                      })}
                    </Table.Body>
                  </Table.Table>
                </Card>
              )}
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
    </>
  )
}
