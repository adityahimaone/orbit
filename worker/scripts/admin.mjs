// Admin actions that must never be public endpoints. They need your Cloudflare login
// (wrangler login, or CLOUDFLARE_API_TOKEN), which is what makes them admin only.
//
//   node scripts/admin.mjs bootstrap              one-time code for the first passkey
//   node scripts/admin.mjs agent-token <label>    new token for the VPS agent (scopes: devices,services)
//   node scripts/admin.mjs agent-token <label> vault,skills
//                                                 token for your own computer: send Bitwarden counts, read the skills
//   node scripts/admin.mjs agent-token <label> office
//                                                 token for the office connector by hand; the Connect button in Orbit makes one by itself
//   node scripts/admin.mjs agent-scopes <label> <scopes>
//                                                 change what an existing token may send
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
const [command, label = 'vps', scopes = 'devices,services'] = args.filter((a) => !a.startsWith('--'))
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

function checkAgent() {
  if (!/^[\w .-]{1,40}$/.test(label)) throw new Error('label: letters, digits, space, dot, dash; at most 40')
  const wanted = scopes.split(',')
  const within = (set) => new Set(wanted).size === wanted.length && wanted.every((s) => set.includes(s))
  // "ai" is in both: the VPS agent sends 9Router's numbers, your computer those of its assistants.
  if (!(within(['devices', 'services', 'ai']) || within(['vault', 'skills', 'skills-send', 'ai']) || scopes === 'vault-read' || scopes === 'office' || scopes === 'gateway')) throw new Error('scopes, separated by commas: from devices, services and ai (VPS); or from vault, skills (read), skills-send and ai (your computer); or vault-read, office or gateway alone')
}

if (command === 'bootstrap') {
  const code = token()
  audit('bootstrap.code', '')
  sql(`DELETE FROM bootstrap; INSERT INTO bootstrap VALUES (${quote(sha256(code))}, ${now + 600})`)
  console.log(`One-time code (10 minutes):\n${code}`)
} else if (command === 'agent-token') {
  checkAgent()
  const secret = token()
  const id = token(9)
  audit('agent.token', `${label} ${scopes}`)
  sql(`INSERT INTO agent_tokens (id, label, token_hash, created_at, scopes) VALUES (${quote(id)}, ${quote(label)}, ${quote(sha256(secret))}, ${now}, ${quote(scopes)})`)
  const place = scopes === 'gateway' ? 'Put it in the env file of orbit-gateway as the variable named by orbit.token_env' : scopes === 'office' ? 'On your Mac run "orbit-office set ORBIT_OFFICE_TOKEN" and paste it there' : scopes === 'vault-read' ? 'Paste it into the browser extension when it exists; keep it nowhere else' : /vault|skills/.test(scopes) ? 'On your own computer run "orbit-link set ORBIT_COMPUTER_TOKEN" and paste it there' : 'Put it in /etc/orbit/agent.env as ORBIT_AGENT_TOKEN'
  console.log(`Agent token "${label}" (shown once). ${place}:\n${secret}`)
} else if (command === 'agent-scopes') {
  checkAgent()
  const found = sql(`SELECT id FROM agent_tokens WHERE label = ${quote(label)} AND revoked_at = 0`)
  if (found.length !== 1) throw new Error(`${found.length} active tokens are labelled "${label}", expected 1`)
  audit('agent.scopes', `${label} ${scopes}`)
  sql(`UPDATE agent_tokens SET scopes = ${quote(scopes)} WHERE id = ${quote(found[0].id)}`)
  console.log(`Token "${label}" may now send: ${scopes}`)
} else if (command === 'verify') {
  const rows = sql('SELECT * FROM audit ORDER BY seq')
  let prev = ''
  for (const [i, r] of rows.entries()) {
    if (r.seq !== i + 1 || r.prev_hash !== prev || r.hash !== chainHash(prev, r.seq, r.at, r.actor, r.action, r.target)) throw new Error(`audit chain broken at seq ${i + 1}`)
    prev = r.hash
  }
  console.log(`audit chain ok (${rows.length} entries)`)
} else {
  console.error('usage: node scripts/admin.mjs bootstrap | agent-token <label> [scopes] | agent-scopes <label> <scopes> | verify  [--local]')
  process.exit(2)
}
