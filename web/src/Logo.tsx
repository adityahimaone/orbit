import { useId } from 'react'

/** A planet, its eccentric orbit, and one satellite passing the narrow point. It also works as a loader: `spin`. */
export function Mark({ size = 24, spin }: { size?: number; spin?: boolean }) {
  const id = useId()
  return (
    <svg className={`mark${spin ? ' spin' : ''}`} viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true">
      <mask id={id}><path d="M0 0h24v24H0z" fill="#fff" /><circle cx="18.08" cy="5.92" r="4.1" fill="#000" /></mask>
      <g>
        <path mask={`url(#${id})`} fillRule="evenodd" d="M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20ZM13.56 3.84a6.6 6.6 0 1 1 0 13.2a6.6 6.6 0 1 1 0-13.2Z" />
        <circle cx="18.08" cy="5.92" r="2.7" />
      </g>
      <circle cx="12.7" cy="11.3" r="2.6" />
    </svg>
  )
}

/** The mark on its blue tile. */
export const Badge = ({ size = 32 }: { size?: number }) => (
  <span className="logotile" style={{ width: size, height: size, borderRadius: size * 0.28 }}><Mark size={size * 0.64} /></span>
)

export const Logo = ({ size }: { size?: number }) => <span className="logo"><Badge size={size} /><span className="t">Orbit</span></span>
