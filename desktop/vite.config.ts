import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The icons, the logo, the colours and some words come from ../web, so that both look the same.
export default defineConfig({
  plugins: [react()],
  resolve: { dedupe: ['react', 'react-dom'] },
  server: { port: 5180, strictPort: true, fs: { allow: ['.', '../web/src'] } },
  // The web view of the oldest supported macOS.
  build: { target: 'safari15.6' },
})
