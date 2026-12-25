// Writes wrangler.deploy.jsonc with the real D1 database id from ORBIT_D1_ID.
// The id is not a secret, but it is per account, so it is not committed.
import { readFileSync, writeFileSync } from 'node:fs'

const id = process.env.ORBIT_D1_ID ?? ''
if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('set ORBIT_D1_ID to the D1 database id')
const file = new URL('../wrangler.jsonc', import.meta.url)
writeFileSync(new URL('../wrangler.deploy.jsonc', import.meta.url), readFileSync(file, 'utf8')
  .replace('00000000-0000-0000-0000-000000000000', id)
  // The Worker learns which database it is, without touching the variables set in the dashboard.
  .replace('"observability"', `"define": { "ORBIT_D1_UUID": ${JSON.stringify(JSON.stringify(id))} },\n  "observability"`))
