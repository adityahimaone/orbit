import { toast } from '../actions'
import { t } from '../i18n'
import { Button } from '../ui/button'

/** Text to paste somewhere else, with a button that copies it. */
export function Copy({ text, label }: { text: string; label: string }) {
  const copy = () => navigator.clipboard.writeText(text).then(() => toast.success(t('agents.copied')), () => toast.error(t('agents.copyFailed')))
  return (
    <>
      <div className="copyhead"><h3>{label}</h3><Button type="button" className="btn small" aria-label={`${t('agents.copy')}: ${label}`} onClick={copy}>{t('agents.copy')}</Button></div>
      <pre className="definition">{text}</pre>
    </>
  )
}
