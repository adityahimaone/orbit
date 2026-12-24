import '@fontsource/figtree/latin-400.css'
import '@fontsource/figtree/latin-500.css'
import '@fontsource/figtree/latin-600.css'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './theme.css'

const saved = localStorage.getItem('orbit.theme')
document.documentElement.dataset.th = saved ?? (matchMedia('(prefers-color-scheme: light)').matches ? 'siang' : 'malam')
document.documentElement.dataset.density = localStorage.getItem('orbit.density') ?? 'lega'
createRoot(document.getElementById('root')!).render(<App />)
