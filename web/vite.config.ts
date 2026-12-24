import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Keeps web/dist/.gitkeep so `go build` works before the first UI build.
export default defineConfig({
  plugins: [react(), { name: 'gitkeep', generateBundle() { this.emitFile({ type: 'asset', fileName: '.gitkeep', source: '' }) } }],
  server: { proxy: { '/api': 'http://localhost:8790' } },
})
