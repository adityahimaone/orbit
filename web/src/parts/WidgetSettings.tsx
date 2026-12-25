import { t } from '../i18n'
import { NAME_MAX, partsOf, type Part, type Widget } from '../layout'
import { Button } from '../ui/button'
import { Option } from '../ui/checkbox'
import { TextField } from '../ui/form'
import { Modal } from '../ui/kit'

/** One widget's name and what it shows. Changes apply at once and are kept in this browser. */
export default function WidgetSettings({ w, title, onChange, onClose }: { w: Widget; title: string; onChange: (next: Widget) => void; onClose: () => void }) {
  const parts = partsOf(w.id)
  const off = w.off ?? []
  const toggle = (part: Part, on: boolean) => {
    const next = on ? off.filter((x) => x !== part) : [...off, part]
    onChange({ ...w, off: next.length ? next : undefined })
  }
  return (
    <Modal title={t('widget.settings.title', { title: w.title || title })} onClose={onClose}>
      <form className="wset" onSubmit={(e) => { e.preventDefault(); onClose() }}>
        <TextField label={t('widget.settings.name')} placeholder={title} maxLength={NAME_MAX} value={w.title ?? ''} onChange={(v) => onChange({ ...w, title: v || undefined })} />
        {w.id !== 'map' && parts.includes('value') && (
          <TextField label={t('widget.settings.label')} placeholder={t('widget.settings.labelHint')} maxLength={NAME_MAX} value={w.label ?? ''} onChange={(v) => onChange({ ...w, label: v || undefined })} />
        )}
        {!!parts.length && (
          <div role="group" aria-labelledby="wset-show" className="wsetlist">
            <strong id="wset-show">{t('widget.settings.show')}</strong>
            {parts.map((part) => {
              const name = t(`widget.settings.part.${w.id === 'map' && part === 'value' ? 'mapValue' : part}`)
              return <Option key={part} label={name} checked={!off.includes(part)} onChange={(on) => toggle(part, on)} />
            })}
          </div>
        )}
        <p className="m">{t(parts.length ? 'widget.settings.hint' : 'widget.settings.hintName')}</p>
        <div className="row end">
          <Button type="button" className="btn" disabled={!w.title && !w.label && !off.length} onClick={() => onChange({ ...w, title: undefined, label: undefined, off: undefined })}>{t('widget.settings.reset')}</Button>
          <Button type="submit" className="primary">{t('widget.settings.done')}</Button>
        </div>
      </form>
    </Modal>
  )
}
