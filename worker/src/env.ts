export interface Env {
  DB: D1Database
  ASSETS: Fetcher
  /** One object per computer that shares MCP servers, see link.ts. */
  LINK?: DurableObjectNamespace
  /** Open pages waiting to hear that something changed. */
  BOARD?: DurableObjectNamespace
  /** The object that copies D1 databases to Turso, see backup-runner.ts. */
  BACKUP?: DurableObjectNamespace
  ORBIT_ORIGIN?: string
  ORBIT_ACCESS_TEAM_DOMAIN?: string
  ORBIT_ACCESS_AUD?: string
  /** AUD of the separate Access application that covers /api/agent/* with a service token. */
  ORBIT_ACCESS_AGENT_AUD?: string
  /** AUD of the Access application that covers /mcp/* with service tokens, for the owner's agents. */
  ORBIT_ACCESS_MCP_AUD?: string
  ORBIT_PIN_PEPPER?: string
  ORBIT_CF_TOKEN?: string
  ORBIT_CF_ACCOUNT_ID?: string
  /** A token with Account Analytics: Read, for the Usage page. */
  ORBIT_CF_ANALYTICS_TOKEN?: string
  ORBIT_GITHUB_TOKEN?: string
  /** TypeSafe API key for Jev. */
  ORBIT_JEV_KEY?: string
  /** A Turso platform token and its organization. Reading needs scope `read`; backups also need db:create, db:delete and db:mint-token. */
  ORBIT_TURSO_TOKEN?: string
  ORBIT_TURSO_ORG?: string
  /** 64 hex characters. Encrypts the credentials of MCP connections. */
  ORBIT_VAULT_KEY?: string
  /** '1' once /oauth/client.json can be read without Access. Some services only accept clients they can look up there. */
  ORBIT_OAUTH_DOCUMENT?: string
  /** Bot token and chat for alerts. */
  ORBIT_TELEGRAM_TOKEN?: string
  ORBIT_TELEGRAM_CHAT?: string
  /** The commit this code was built from, set by the deploy workflow. */
  ORBIT_COMMIT?: string
  ORBIT_EXTRA_HOSTS?: string
  ORBIT_IMPORTANT_NODES?: string
  /** Skips Access validation. Only honoured on localhost. */
  ORBIT_DEV?: string
  /** Sample data for Cloudflare and GitHub. Only honoured together with ORBIT_DEV. */
  ORBIT_DEMO?: string
}

/** Everything that tests replace. */
export interface Deps {
  now: () => number
  fetch: typeof fetch
  /** Replaces the Access JWKS lookup in tests. */
  accessKey?: import('jose').JWTVerifyGetKey
}

export const realDeps: Deps = { now: () => Date.now(), fetch: (i, o) => fetch(i, o) }

export const seconds = (d: Deps) => Math.floor(d.now() / 1000)

const local = (h: string) => h === 'localhost' || h === '127.0.0.1' || h === '[::1]'

/** Dev mode needs a localhost origin AND a localhost request, so it can not be switched on in production. */
export function devMode(env: Env, url: URL) {
  return env.ORBIT_DEV === '1' && local(new URL(env.ORBIT_ORIGIN ?? 'https://unset.invalid').hostname) && local(url.hostname)
}

export const demoMode = (env: Env) => env.ORBIT_DEV === '1' && env.ORBIT_DEMO === '1' && local(new URL(env.ORBIT_ORIGIN ?? 'https://unset.invalid').hostname)

export const list = (v = '') => v.split(/[,\s]+/).filter(Boolean)
