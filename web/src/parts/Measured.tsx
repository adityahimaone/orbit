// What orbit-link said about a device in the last three minutes.
import { age, duration, gigabytes, pct, type Node } from '../format'
import { t } from '../i18n'

export default function Measured({ node, now }: { node: Node; now: number }) {
  if (!node.measured_at) return null
  const g = node.gpu
  return (
    <>
      <dl>
        {node.cpu_pct !== undefined && <><dt>{t('net.processor')}</dt><dd>{pct(node.cpu_pct)}</dd></>}
        {!!node.uptime && <><dt>{t('net.uptime')}</dt><dd>{duration(node.uptime)}</dd></>}
        {g && <><dt>{t('net.gpuUse')}</dt><dd>{t('net.gpuText', { util: g.util_pct, temp: g.temp_c, used: gigabytes(g.mem_used), total: gigabytes(g.mem_total) })}</dd></>}
        {node.battery && <><dt>{t('net.battery')}</dt><dd>{t(node.battery.charging ? 'net.charging' : 'net.onBattery', { pct: node.battery.pct })}</dd></>}
      </dl>
      <p className="m pad">{t('net.measured', { age: age(node.measured_at, now) })}</p>
    </>
  )
}
