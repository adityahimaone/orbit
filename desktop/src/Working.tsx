// What a scan or a clean looks like while it runs: orbits that turn, the bytes counting up and the
// share of the work that is done. Every number on it is real.
import { useEffect, useRef, useState } from 'react'
import { size } from './careLogic'
import { Icon } from './ui'

/** A number that moves to its new value instead of jumping. */
function useCount(target: number) {
  const [shown, set] = useState(target)
  const from = useRef(target)
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { set(target); from.current = target; return }
    const start = performance.now(), was = from.current
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(1, (now - start) / 400), eased = 1 - (1 - t) ** 3
      from.current = was + (target - was) * eased
      set(from.current)
      if (t < 1) frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [target])
  return shown
}

const R = 92, ROUND = 2 * Math.PI * R

export function Working({ kind, bytes, share: part, title, detail }: { kind: 'scan' | 'clean' | 'done'; bytes: number; share: number; title: string; detail?: string }) {
  const count = useCount(bytes)
  return (
    <div className={`working ${kind}`}>
      <div className="orbits" aria-hidden="true">
        {kind === 'scan' && <div className="sweep" />}
        <svg viewBox="0 0 200 200">
          <circle className="track" cx="100" cy="100" r={R} />
          <circle className="arc" cx="100" cy="100" r={R} strokeDasharray={ROUND} strokeDashoffset={ROUND * (1 - Math.min(1, Math.max(0, part)))} />
          <g className="turn a"><circle className="path" cx="100" cy="100" r="74" /><circle className="planet" cx="100" cy="26" r="4" /></g>
          <g className="turn b"><circle className="path" cx="100" cy="100" r="58" /><circle className="planet" cx="158" cy="100" r="3" /><circle className="planet" cx="42" cy="100" r="2" /></g>
        </svg>
        {kind === 'clean' && <div className="pull">{Array.from({ length: 12 }, (_, i) => <span key={i} style={{ rotate: `${i * 30}deg` }}><i style={{ animationDelay: `${(i * 5 % 12) * -100}ms` }} /></span>)}</div>}
        <div className="core">{kind === 'done' && <Icon name="okay" size={24} />}<b>{size(count)}</b></div>
      </div>
      <div className="t">{title}</div>
      <div className="n cut">{detail || ' '}</div>
    </div>
  )
}
