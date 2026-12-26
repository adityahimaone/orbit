import { sum, type Sum } from '../assistants'
import { date, number } from '../format'
import { locale, t } from '../i18n'
import type { Computer } from '../types'
import { Brand } from '../ui/brand'
import { Card, Empty, Sources } from '../ui/kit'
import { Columns, Legend, Segments } from '../ui/plot'
import * as Table from '../ui/table'

const compact = (v: number) => new Intl.NumberFormat(locale(), { notation: v >= 10_000 ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(v)
const money = (currency: string, v: number) => new Intl.NumberFormat(locale(), { style: 'currency', currency }).format(v)
const usd = (v: number) => money('USD', v)

const NAMES: Record<string, string> = {
  claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity', opencode: 'OpenCode', grok: 'Grok', cursor: 'Cursor', pi: 'Pi',
  muse: 'Muse', githubCopilot: 'GitHub Copilot', commandcode: 'Command Code', dsh: 'DeepSeek Harness', deepseek: 'DeepSeek', t3: 'T3 Code',
}
const name = (tool: string) => NAMES[tool] ?? tool
const share = (v: number, total: number) => (v <= 0 || total <= 0 ? '—' : v / total < 0.01 ? '<1%' : `${Math.round((v / total) * 100)}%`)
/** A dash, not 0, where no token of it has a price. */
const cost = (s: Sum) => (s.cost === 0 && s.unpriced > 0 ? '—' : usd(s.cost))

function Figure({ label, value }: { label: string; value: string }) {
  return <div><dt className="m">{label}</dt><dd className="big num">{value}</dd></div>
}

export function Assistants({ computers, now }: { computers: Computer[]; now: number }) {
  if (!computers.length) return <Card title={t('costs.assistants')}><Empty>{t('costs.assistantsEmpty')}</Empty></Card>
  const data = sum(computers, now)
  const { total } = data
  const colors = ['var(--g1)', 'var(--g2)', 'var(--g3)', 'var(--g4)', 'var(--ch-muted)']
  // Five colours, so from the sixth assistant on they share the last one.
  const series = data.tools.length > 5
    ? [...data.tools.slice(0, 4).map((x) => ({ id: x.tool, name: name(x.tool), tools: [x.tool] })), { id: 'other', name: t('costs.others'), tools: data.tools.slice(4).map((x) => x.tool) }]
    : data.tools.map((x) => ({ id: x.tool, name: name(x.tool), tools: [x.tool] }))
  const columns = data.days.map((d) => ({
    id: d.day, label: new Date(`${d.day}T00:00:00Z`).toLocaleDateString(locale(), { day: 'numeric', month: 'short', timeZone: 'UTC' }),
    title: `${date(d.day)}: ${usd(Object.values(d.cost).reduce((a, b) => a + b, 0))}`,
    parts: series.map((s, i) => ({ id: s.id, name: `${s.name} (USD)`, value: Math.round(s.tools.reduce((n, tool) => n + (d.cost[tool] ?? 0), 0) * 100) / 100, color: colors[i] })),
  }))
  return (
    <>
      <Card title={t('costs.assistants')} note={t('costs.assistantsNote')}>
        <div className="pad">
          <Sources sources={computers.map((c) => ({ source: c.name, state: c.state, ok_at: c.at, tried_at: c.at }))} now={now} />
          <dl className="figures">
            <Figure label={t('costs.estimate')} value={cost(total)} />
            <Figure label={t('costs.sessions')} value={compact(total.sessions)} />
            <Figure label={t('costs.tokens')} value={compact(total.tokens)} />
          </dl>
          <p className="m">{t('costs.assistantsEstimate')}</p>
          {total.unpriced > 0 && <p className="m">{t('costs.unpriced', { tokens: compact(total.unpriced) })}</p>}
          {data.balances.map((b) => <p key={`${b.name}|${b.currency}`}>{t('costs.balance', { name: b.name, value: money(b.currency, b.total) })}</p>)}
          {data.problems.length > 0 && (
            <div>
              {data.problems.map((p) => <p key={`${p.computer}|${p.tool}|${p.code}`} className="m">{p.computer}: {t(`costs.problem.${p.code}`, { tool: name(p.tool) })}</p>)}
            </div>
          )}
        </div>
        {!data.tools.length ? <Empty>{t('costs.noAssistantUse')}</Empty> : (
          <Table.Table label={t('costs.assistants')}>
            <Table.Head columns={[t('costs.assistant'), { text: t('costs.estimate'), num: true }, { text: t('costs.share'), num: true }, { text: t('costs.tokens'), num: true }, { text: t('costs.sessions'), num: true }]} />
            <Table.Body>
              {data.tools.map((x) => (
                <Table.Row key={x.tool}>
                  <Table.RowHead><Brand name={name(x.tool)} mark />{name(x.tool)}</Table.RowHead>
                  <Table.Cell className="num">{cost(x)}</Table.Cell>
                  <Table.Cell className="num">{share(x.cost, total.cost)}</Table.Cell>
                  <Table.Cell className="num">{compact(x.tokens)}</Table.Cell>
                  <Table.Cell className="num">{number(x.sessions)}</Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Table>
        )}
      </Card>
      {data.tools.length > 0 && (
        <>
          <Card title={t('costs.dailyCost')}>
            <div className="pageviz">
              <Columns label={t('costs.dailyCost')} height={220} columns={columns} />
              <Legend values={false} parts={series.map((s, i) => ({ id: s.id, name: s.name, value: 0, color: colors[i] }))} />
            </div>
          </Card>
          <Card title={t('costs.breakdown')}>
            <div className="pad">
              <dl className="figures">
                <Figure label={t('costs.cached')} value={compact(total.cacheRead)} />
                <Figure label={t('costs.uncached')} value={compact(total.input + total.cacheWrite)} />
                <Figure label={t('costs.output')} value={compact(total.output)} />
                <Figure label={t('costs.savings')} value={usd(total.savings)} />
              </dl>
              <h3>{t('costs.byType')}</h3>
            </div>
            <div className="pageviz">
              {data.byType.every((v) => v === 0) ? <p className="m">—</p> : (
                <Segments label={t('costs.byType')} format={usd} parts={[t('costs.input'), t('costs.cacheRead'), t('costs.cacheWrite'), t('costs.output')].map((label, i) => ({ id: String(i), name: label, value: data.byType[i], color: colors[i] }))} />
              )}
            </div>
          </Card>
        </>
      )}
    </>
  )
}
