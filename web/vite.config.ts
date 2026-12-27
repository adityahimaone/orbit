import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  // The /2 leaves behind addresses that browsers may have cached as a web page for a year.
  build: { assetsDir: 'assets/2' },
  // `pnpm dev` here talks to `wrangler dev` in ../worker.
  server: { proxy: { '/api': { target: 'http://localhost:8790', ws: true } } },
})
