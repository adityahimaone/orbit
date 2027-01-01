// The Gateway pages as orbit-gateway serves them: `pnpm build:gateway`, then scripts/ui.sh there.
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

const NONE = '\0no-words'

/** The modules that work differently when the gateway serves the pages itself. */
const replaced: Plugin = {
  name: 'gateway-standalone',
  enforce: 'pre',
  resolveId: (source) => (source.endsWith('/passkeySign') ? here('standalone/passkeySign.ts') : source.endsWith('/gatewayBase') ? here('standalone/base.ts')
    // The words of pages this build does not have would only make the gateway bigger.
    : /^\.\/(?!gateway|pages)[a-z0-9]+\.(en|id)$/.test(source) ? NONE : null),
  load: (id) => (id === NONE ? 'export default {}' : null),
}

export default defineConfig({
  root: here('standalone'),
  publicDir: false,
  plugins: [replaced, react()],
  build: { outDir: here('dist-gateway'), emptyOutDir: true },
})
