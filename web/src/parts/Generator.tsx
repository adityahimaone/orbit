import { Meter, MeterIndicator, MeterTrack } from '@ui-sdk/react/meter'
import { useCallback, useEffect, useState } from 'react'
import { toast } from '../actions'
import { CLEAR_AFTER, copyAndClear } from '../clipboard'
import { passphrase, password, passwordBits, phraseBits, strength, type SetName } from '../generate'
import { t } from '../i18n'
import { Button } from '../ui/button'
import { Check } from '../ui/checkbox'
import { Card, Segmented, Skeleton } from '../ui/kit'
import { Picker } from '../ui/picker'
import { Range } from '../ui/range'

const SET_NAMES: SetName[] = ['lower', 'upper', 'digits', 'symbols']

/** Made, shown and copied in this browser. It is never sent, stored or listed. */
export default function Generator() {
  const [mode, setMode] = useState<'password' | 'phrase'>('password')
  const [length, setLength] = useState(20)
  const [sets, setSets] = useState<SetName[]>(SET_NAMES)
  const [plain, setPlain] = useState(false)
  const [count, setCount] = useState(5)
  const [separator, setSeparator] = useState('-')
  const [capital, setCapital] = useState(false)
  const [digit, setDigit] = useState(false)
  const [list, setList] = useState<string[] | null>(null)
  const [value, setValue] = useState('')

  useEffect(() => {
    if (mode === 'phrase' && !list) import('../words/eff.txt?raw').then((m) => setList(m.default.trim().split('\n')), () => toast.error(t('errors.network')))
  }, [mode, list])

  const make = useCallback(() => {
    if (mode === 'password') setValue(password(length, sets, plain))
    else setValue(list ? passphrase(list, { words: count, separator, capital, digit }) : '')
  }, [mode, length, sets, plain, list, count, separator, capital, digit])
  useEffect(make, [make])

  const bits = mode === 'password' ? passwordBits(length, sets, plain) : phraseBits(7776, { words: count, separator, capital, digit })
  const level = strength(bits)
  const copy = () => copyAndClear(value, () => toast.info(t('gen.cleared'))).then(() => toast.success(t('gen.copied', { seconds: CLEAR_AFTER })), () => toast.error(t('agents.copyFailed')))
  const option = (label: string, checked: boolean, onChange: (on: boolean) => void, disabled?: boolean) => (
    <span className="option" key={label}><Check label={label} checked={checked} onChange={onChange} disabled={disabled} /><span aria-hidden="true">{label}</span></span>
  )
  return (
    <Card title={t('gen.title')} note={t('gen.note')}>
      <div className="pad gen">
        <Segmented label={t('gen.mode')} value={mode} onChange={(v) => { setValue(''); setMode(v) }} options={[['password', t('gen.password')], ['phrase', t('gen.phrase')]]} />
        {mode === 'phrase' && !list ? <Skeleton rows={1} /> : <pre className="definition generated" aria-live="polite">{value || t('gen.none')}</pre>}
        <div className="row">
          <Button type="button" className="primary" onClick={copy} disabled={!value}>{t('agents.copy')}</Button>
          <Button type="button" className="btn" onClick={make}>{t('gen.again')}</Button>
        </div>
        <div className="strength">
          <Meter className="meter" value={Math.min(100, Math.round(bits / 1.28))} aria-label={t('gen.strength')} data-level={level === 'weak' ? 'high' : undefined}><MeterTrack><MeterIndicator /></MeterTrack></Meter>
          <span className="m">{t(`gen.level.${level}`)} · {t('gen.bits', { bits })}</span>
        </div>
        {mode === 'password' ? (
          <>
            <Range label={t('gen.length')} value={length} min={8} max={64} onChange={setLength} />
            <div className="options">
              {SET_NAMES.map((s) => option(t(`gen.sets.${s}`), sets.includes(s), (on) => setSets(SET_NAMES.filter((x) => (x === s ? on : sets.includes(x)))), sets.length === 1 && sets.includes(s)))}
              {option(t('gen.plain'), plain, setPlain)}
            </div>
          </>
        ) : (
          <>
            <Range label={t('gen.words')} value={count} min={3} max={10} onChange={setCount} />
            <Picker label={t('gen.separator')} value={separator} onChange={setSeparator} options={[['-', t('gen.separators.dash')], ['.', t('gen.separators.dot')], [' ', t('gen.separators.space')], ['_', t('gen.separators.line')]]} />
            <div className="options">
              {option(t('gen.capital'), capital, setCapital)}
              {option(t('gen.digit'), digit, setDigit)}
            </div>
          </>
        )}
        <p className="m">{t('gen.clipboard', { seconds: CLEAR_AFTER })}</p>
      </div>
    </Card>
  )
}
