import { Slider, SliderControl, SliderIndicator, SliderThumb, SliderTrack } from '@ui-sdk/react/slider'

/** A whole number on a track, with its value written out. */
export function Range({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <div className="field">
      <span className="rangehead" aria-hidden="true">{label}<strong>{value}</strong></span>
      <Slider className="range" value={value} min={min} max={max} onValueChange={(v) => typeof v === 'number' && onChange(v)}>
        <SliderControl>
          <SliderTrack><SliderIndicator /></SliderTrack>
          <SliderThumb aria-label={label} />
        </SliderControl>
      </Slider>
    </div>
  )
}
