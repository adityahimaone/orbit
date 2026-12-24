import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  // `pnpm dev` here talks to `wrangler dev` in ../worker.
  server: { proxy: { '/api': 'http://localhost:8790' } },
})
