// The apps Orbit offers to connect, and the servers it never talks to.
import { publicUrl } from './modules/apps.ts'

/**
 * `oauth`: sign in, Orbit registers itself. `client`: sign in, but the owner first makes an
 * OAuth client there. `document`: only accepts clients with a public description, see oauth.ts.
 * `later`: listed so the reason is visible, can not be connected yet.
 */
export type Access = 'oauth' | 'client' | 'document' | 'token' | 'none' | 'later'
export type App = { id: string; name: string; url: string; access: Access; help?: string; scopes?: string[]; params?: Record<string, string> }

const GOOGLE = 'https://www.googleapis.com/auth/'
const google = (id: string, name: string, host: string, ...scopes: string[]): App => ({
  id, name, url: `https://${host}.googleapis.com/mcp/v1`, access: 'client', help: 'https://developers.google.com/workspace/guides/configure-mcp-servers',
  // Reading only. Google itself then refuses to send, change or delete, whatever a rule here says.
  scopes: scopes.map((s) => GOOGLE + s),
  // Without these Google gives no refresh token, and the sign-in ends after an hour.
  params: { access_type: 'offline', prompt: 'consent' },
})

export const catalogue: App[] = [
  // Kept in builtin.ts, which this file can not import without a circle.
  { id: 'orbit', name: 'Orbit', url: 'orbit://self', access: 'none' },
  google('gmail', 'Gmail', 'gmailmcp', 'gmail.readonly'),
  google('google-drive', 'Google Drive', 'drivemcp', 'drive.readonly'),
  google('google-calendar', 'Google Calendar', 'calendarmcp', 'calendar.calendarlist.readonly', 'calendar.events.freebusy', 'calendar.events.readonly'),
  google('google-docs', 'Google Docs', 'docsmcp', 'drive.readonly', 'documents.readonly'),
  google('google-sheets', 'Google Sheets', 'sheetsmcp', 'drive.readonly', 'spreadsheets.readonly'),
  google('google-slides', 'Google Slides', 'slidesmcp', 'drive.readonly', 'presentations.readonly'),
  google('google-tasks', 'Google Tasks', 'tasksmcp', 'tasks.readonly'),
  { id: 'github', name: 'GitHub', url: 'https://api.githubcopilot.com/mcp/readonly', access: 'token', help: 'https://github.com/settings/personal-access-tokens/new' },
  { id: 'figma', name: 'Figma', url: 'https://mcp.figma.com/mcp', access: 'later', help: 'https://developers.figma.com/docs/figma-mcp-server/' },
  { id: 'cloudflare', name: 'Cloudflare', url: 'https://mcp.cloudflare.com/mcp', access: 'oauth' },
  { id: 'vercel', name: 'Vercel', url: 'https://mcp.vercel.com/', access: 'document' },
  { id: 'notion', name: 'Notion', url: 'https://mcp.notion.com/mcp', access: 'oauth' },
  { id: 'linear', name: 'Linear', url: 'https://mcp.linear.app/mcp', access: 'oauth' },
  { id: 'todoist', name: 'Todoist', url: 'https://ai.todoist.net/mcp', access: 'oauth' },
  { id: 'sentry', name: 'Sentry', url: 'https://mcp.sentry.dev/mcp', access: 'oauth' },
  { id: 'supabase', name: 'Supabase', url: 'https://mcp.supabase.com/mcp', access: 'oauth' },
  { id: 'huggingface', name: 'Hugging Face', url: 'https://huggingface.co/mcp', access: 'none' },
  { id: 'exa', name: 'Exa', url: 'https://mcp.exa.ai/mcp', access: 'none' },
  { id: 'context7', name: 'Context7', url: 'https://mcp.context7.com/mcp', access: 'none' },
  { id: 'deepwiki', name: 'DeepWiki', url: 'https://mcp.deepwiki.com/mcp', access: 'none' },
]

/** Found by address, so a server typed in by hand gets the same limits as one picked from the list. */
export const appOf = (url: string) => catalogue.find((a) => a.url === url)

/** Office systems and password managers stay outside, whatever a form or another server says. */
export function forbiddenHost(host: string) {
  return /(^|\.)(fast-8\.com|bitwarden\.(com|eu|net))$/.test(host) || /bitwarden|vaultwarden/i.test(host)
}

/** An address that another service named. Null when Orbit must not go there. */
export function reachable(v: unknown) {
  const url = typeof v === 'string' ? publicUrl(v) : null
  return url && !forbiddenHost(new URL(url).hostname) ? url : null
}
