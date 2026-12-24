import type { CSSProperties } from 'react'

const DOTS = [[1, 1], [3.5, 4], [6, 7], [3.5, 10], [1, 13]]

/** Three arrows made of dots, for the one button that leads onward. */
export const Chevrons = () => (
  <span className="dots3" aria-hidden="true">
    {[0, 1, 2].map((i) => <svg key={i} style={{ '--i': i } as CSSProperties} width="7" height="14" viewBox="0 0 7 14" fill="currentColor">{DOTS.map(([x, y]) => <circle key={y} cx={x} cy={y} r="1" />)}</svg>)}
  </span>
)
