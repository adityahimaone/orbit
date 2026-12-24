// Validates the Cf-Access-Jwt-Assertion header added by Cloudflare Access.
// https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/
import { createRemoteJWKSet, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose'

const sets = new Map<string, JWTVerifyGetKey>()

function remote(team: string) {
  let s = sets.get(team)
  // jose caches the keys and refetches on an unknown key id, with a cooldown.
  if (!s) sets.set(team, (s = createRemoteJWKSet(new URL(`${team}/cdn-cgi/access/certs`))))
  return s
}

export async function accessClaims(token: string | null, team: string, aud: string, key?: JWTVerifyGetKey): Promise<JWTPayload | null> {
  if (!token || !team || !aud) return null
  team = team.replace(/\/+$/, '')
  try {
    const { payload } = await jwtVerify(token, key ?? remote(team), { issuer: team, audience: aud, algorithms: ['RS256'], requiredClaims: ['exp'] })
    return payload
  } catch {
    return null
  }
}
