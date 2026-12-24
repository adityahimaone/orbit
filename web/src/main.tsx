import '@fontsource/figtree/latin-400.css'
import '@fontsource/figtree/latin-500.css'
import '@fontsource/figtree/latin-600.css'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { Boundary } from './Boundary'
import { savedLang, setLang } from './i18n'
import { watchChunks } from './recover'
import './theme.css'

watchChunks()

const saved = localStorage.getItem('orbit.theme')
document.documentElement.dataset.th = saved ?? (matchMedia('(prefers-color-scheme: light)').matches ? 'siang' : 'malam')
document.documentElement.dataset.density = localStorage.getItem('orbit.density') ?? 'lega'
// Indonesian is a separate chunk: wait for it so the first paint is already in the chosen language.
void setLang(savedLang(), false).catch(() => {}).then(() => createRoot(document.getElementById('root')!).render(<Boundary full><App /></Boundary>))
