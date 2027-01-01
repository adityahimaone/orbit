// The tile that names a provider: its maker's mark, or its first letter.
import { markOf } from '../../gateway-catalog'
import { marks } from '../../ui/providerMarks'

export function ProviderMark({ preset, name, size = 22 }: { preset?: string; name: string; size?: number }) {
  const mark = marks[markOf(preset)]
  return (
    <span className="gwmark" aria-hidden="true">
      {mark ? <svg viewBox="0 0 24 24" width={size} height={size} fill={mark.hex ? `#${mark.hex}` : 'currentColor'} fillRule="evenodd"><path d={mark.path} /></svg> : name.slice(0, 1).toUpperCase()}
    </span>
  )
}
