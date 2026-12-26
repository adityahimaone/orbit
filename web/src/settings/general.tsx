import { useEffect, useState, type FormEvent } from 'react'
import { theme } from '../actions'
import { api } from '../api'
import { setLang, t, useLang, type Lang } from '../i18n'
import { reload } from '../live'
import { Button } from '../ui/button'
import { TextField } from '../ui/form'
import { Card, Segmented } from '../ui/kit'
import { toast } from '../ui/toaster'

export function Language() {
  const [name, setName] = useState('')
  const [saved, setSaved] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    api<{ name?: string }>('/api/prefs').then((p) => {
      const next = p.name ?? ''
      setName(next)
      setSaved(next)
    }, () => {})
  }, [])

  const choose = async (next: Lang) => {
    // Saved on the account first so other browsers follow; the page redraws in the new language.
    await api('/api/prefs', 'PUT', { lang: next }).catch(() => {})
    await setLang(next)
  }

  const saveName = async (e: FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      const next = name.trim()
      await api('/api/prefs', 'PUT', { name: next })
      setName(next)
      setSaved(next)
      reload()
      toast.success(t('common.saved'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card quiet title={t('settings.language')}>
      <ul className="list">
        <li><div><strong>{t('settings.language')}</strong></div><Segmented label={t('settings.language')} value={useLang()} onChange={choose} options={[['en', 'English'], ['id', 'Bahasa Indonesia']]} /></li>
        <li>
          <div>
            <strong>{t('settings.greetingName')}</strong>
            <p className="m">{t('settings.greetingNameNote')}</p>
          </div>
          <form className="row" onSubmit={saveName}>
            <TextField label={t('settings.greetingName')} placeholder={t('settings.greetingNamePlaceholder')} maxLength={60} value={name} onChange={setName} />
            <Button type="submit" className="btn" disabled={saving || name.trim() === saved}>{t('common.save')}</Button>
          </form>
        </li>
      </ul>
    </Card>
  )
}

export function Appearance() {
  const [mode, setMode] = useState<'sistem' | 'siang' | 'malam'>(() => (localStorage.getItem('orbit.theme') as 'siang' | 'malam') ?? 'sistem')
  const [density, setDensity] = useState<'lega' | 'padat'>(() => (localStorage.getItem('orbit.density') === 'padat' ? 'padat' : 'lega'))
  return (
    <Card quiet title={t('settings.pages.appearance.label')}>
      <ul className="list">
        <li><div><strong>{t('settings.theme')}</strong></div><Segmented label={t('settings.theme')} value={mode} onChange={(v) => { setMode(v); theme(v) }} options={[['sistem', t('settings.system')], ['siang', t('settings.light')], ['malam', t('settings.dark')]]} /></li>
        <li><div><strong>{t('settings.density')}</strong></div><Segmented label={t('settings.density')} value={density} onChange={(v) => { setDensity(v); localStorage.setItem('orbit.density', v); document.documentElement.dataset.density = v }} options={[['lega', t('settings.comfortable')], ['padat', t('settings.compact')]]} /></li>
      </ul>
    </Card>
  )
}

export function General() {
  return <><Language /><Appearance /></>
}
