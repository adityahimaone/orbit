// Admin actions that must never be public endpoints. They need your Cloudflare login
// (wrangler login, or CLOUDFLARE_API_TOKEN), which is what makes them admin only.
//
//   node scripts/admin.mjs bootstrap              one-time code for the first passkey
//   node scripts/admin.mjs agent-token <label>    new token for the VPS agent
//   node scripts/admin.mjs verify                 check the audit hash chain
//
// Add --local to work on the local dev database.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chainHash } from '../src/audit.ts'
import { sha256, token } from '../src/util.ts'

const args = process.argv.slice(2)
const local = args.includes('--local')
const [command, label = 'vps'] = args.filter((a) => !a.startsWith('--'))
const dir = fileURLToPath(new URL('..', import.meta.url))
const config = !local && existsSync(dir + 'wrangler.deploy.jsonc') ? 'wrangler.deploy.jsonc' : 'wrangler.jsonc'

function sql(command) {
  const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'orbit', local ? '--local' : '--remote', '--config', config, '--json', '--command', command], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
  return JSON.parse(out.slice(out.indexOf('[')))[0].results
}

const quote = (v) => `'${String(v).replaceAll("'", "''")}'`
const now = Math.floor(Date.now() / 1000)

function audit(action, target) {
  const last = sql('SELECT seq, hash FROM audit ORDER BY seq DESC LIMIT 1')[0]
  const seq = (last?.seq ?? 0) + 1
  const prev = last?.hash ?? ''
  sql(`INSERT INTO audit VALUES (${seq}, ${now}, 'cli', ${quote(action)}, ${quote(target)}, ${quote(prev)}, ${quote(chainHash(prev, seq, now, 'cli', action, target))})`)
}

if (command === 'bootstrap') {
  const code = token()
  audit('bootstrap.code', '')
  sql(`DELETE FROM bootstrap; INSERT INTO bootstrap VALUES (${quote(sha256(code))}, ${now + 600})`)
  console.log(`One-time code (10 minutes):\n${code}`)
} else if (command === 'agent-token') {
  if (!/^[\w .-]{1,40}$/.test(label)) throw new Error('label: letters, digits, space, dot, dash; at most 40')
  const secret = token()
  const id = token(9)
  audit('agent.token', label)
  sql(`INSERT INTO agent_tokens (id, label, token_hash, created_at) VALUES (${quote(id)}, ${quote(label)}, ${quote(sha256(secret))}, ${now})`)
  console.log(`Agent token "${label}" (shown once). Put it in /etc/orbit/agent.env as ORBIT_AGENT_TOKEN:\n${secret}`)
} else if (command === 'verify') {
  const rows = sql('SELECT * FROM audit ORDER BY seq')
  let prev = ''
  for (const [i, r] of rows.entries()) {
    if (r.seq !== i + 1 || r.prev_hash !== prev || r.hash !== chainHash(prev, r.seq, r.at, r.actor, r.action, r.target)) throw new Error(`audit chain broken at seq ${i + 1}`)
    prev = r.hash
  }
  console.log(`audit chain ok (${rows.length} entries)`)
} else {
  console.error('usage: node scripts/admin.mjs bootstrap | agent-token <label> | verify  [--local]')
  process.exit(2)
}
