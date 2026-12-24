// Fails the build when the initial JavaScript passes 200 KB gzip.
import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'

const html = readFileSync('dist/index.html', 'utf8')
const files = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.js)"/g)].map((m) => m[1])
if (!files.length) throw new Error('no initial scripts found')
const size = files.reduce((n, f) => n + gzipSync(readFileSync(`dist/${f}`)).length, 0)
console.log(`initial JS ${(size / 1000).toFixed(1)} KB gzip (budget 200)`)
if (size > 200_000) process.exit(1)
