// Fails the build when the initial JavaScript passes 200 KB gzip, or the lazy chart chunk 130 KB.
import { readdirSync, readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'

const html = readFileSync('dist/index.html', 'utf8')
const files = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.js)"/g)].map((m) => m[1])
if (!files.length) throw new Error('no initial scripts found')
const size = files.reduce((n, f) => n + gzipSync(readFileSync(`dist/${f}`)).length, 0)
console.log(`initial JS ${(size / 1000).toFixed(1)} KB gzip (budget 200)`)
if (size > 200_000) process.exit(1)

const charts = readdirSync('dist/assets/2').filter((f) => /^charts-.*\.js$/.test(f))
if (charts.length !== 1) throw new Error('expected one chart chunk')
if (files.includes(`assets/2/${charts[0]}`)) throw new Error('charts must load lazily')
const chart = gzipSync(readFileSync(`dist/assets/2/${charts[0]}`)).length
console.log(`chart JS ${(chart / 1000).toFixed(1)} KB gzip (budget 130)`)
if (chart > 130_000) process.exit(1)
