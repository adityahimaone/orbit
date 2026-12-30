import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './app.css'
import { useView } from './api'
import { Capture } from './Capture'
import { Cards } from './Cards'
import { Command } from './Command'
import { Main } from './Window'
import { Popover } from './Popover'
import { speak } from './words'

const kind = new URLSearchParams(location.search).get('w') ?? 'popover'
const Page = { popover: Popover, capture: Capture, command: Command, cards: Cards, main: Main }[kind] ?? Popover

function App() {
  const view = useView()
  const [dark, setDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  useEffect(() => {
    const m = matchMedia('(prefers-color-scheme: dark)'), change = () => setDark(m.matches)
    m.addEventListener('change', change)
    return () => m.removeEventListener('change', change)
  }, [])
  if (!view) return null
  const theme = view.settings.theme === 'system' ? (dark ? 'dark' : 'light') : view.settings.theme
  document.documentElement.dataset.th = theme === 'light' ? 'siang' : 'malam'
  speak(view.settings.lang)
  return <Page view={view} />
}

createRoot(document.getElementById('root')!).render(<App />)
