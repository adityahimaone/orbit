// Logos of the services Orbit knows, from Simple Icons (CC0) and brandPaths.ts. Others get their first letter.
// The marks belong to their owners; here they only name the service.
import { siApple, siBitwarden, siClaude, siCloudflare, siDebian, siDeepseek, siDiscord, siFigma, siGithub, siGitlab, siGmail, siGooglecalendar, siGoogledocs, siGoogledrive, siGooglegemini, siGooglesheets, siGoogleslides, siGoogletasks, siHuggingface, siLinear, siLinux, siModelcontextprotocol, siNotion, siObsidian, siOpencode, siSentry, siSpotify, siSupabase, siTailscale, siTelegram, siTodoist, siTurso, siUbuntu, siVercel } from 'simple-icons'
import { brandKey } from '../brandKey'
import { antigravity, claudeCode, codex, commandCode, cursor, githubCopilot, grok, muse, openai, pi } from './brandPaths'

type Logo = { path: string; hex: string }
const own = (path: string, hex = '000000'): Logo => ({ path, hex })

const logos: Record<string, Logo> = {
  gmail: siGmail, 'google-drive': siGoogledrive, 'google-calendar': siGooglecalendar, 'google-docs': siGoogledocs, 'google-sheets': siGooglesheets, 'google-slides': siGoogleslides, 'google-tasks': siGoogletasks,
  github: siGithub, gitlab: siGitlab, figma: siFigma, cloudflare: siCloudflare, vercel: siVercel, notion: siNotion, linear: siLinear, todoist: siTodoist, sentry: siSentry, supabase: siSupabase, huggingface: siHuggingface,
  bitwarden: siBitwarden, tailscale: siTailscale, telegram: siTelegram, turso: siTurso, obsidian: siObsidian, discord: siDiscord, spotify: siSpotify,
  apple: siApple, linux: siLinux, ubuntu: siUbuntu, debian: siDebian, windows: own('M1 3.5 10.5 2.2V11.4H1zM11.8 2 23 .5V11.4H11.8zM1 12.6h9.5v9.2L1 20.5zM11.8 12.6H23v10.9L11.8 22z', '0078D4'),
  claude: siClaude, 'claude-code': own(claudeCode, 'D97757'), chatgpt: own(openai), codex: own(codex), opencode: siOpencode, antigravity: own(antigravity, '3186FF'), gemini: siGooglegemini,
  dsh: own(siDeepseek.path, siDeepseek.hex), muse: own(muse, '0866FF'), mcp: siModelcontextprotocol, other: siModelcontextprotocol,
  commandcode: own(commandCode), grok: own(grok), cursor: own(cursor), pi: own(pi), githubcopilot: own(githubCopilot),
  // T3 Code publishes no mark in either set, so this is a plain "T3" in its shape.
  t3code: own('M2 5h11v3H9v11H6V8H2zM14 5h8v2.6l-3.1 3.1c2.200.4 3.600 2 3.600 4.100 0 2.600-2 4.400-4.700 4.400-2.100 0-3.800-1-4.500-2.800l2.600-1.200c.4 1 1 1.500 1.9 1.500 1.1 0 1.8-.8 1.8-1.900s-.8-1.900-2.100-1.900h-1.3v-2.200L18.3 8H14z'),
}
// Near-black logos would disappear at night, so they take the text colour.
const PLAIN = new Set(['github', 'vercel', 'notion', 'sentry', 'tailscale', 'apple', 'chatgpt', 'codex', 'opencode', 'mcp', 'other', 't3code', 'commandcode', 'grok', 'cursor', 'pi', 'githubcopilot'])

const Glyph = ({ id, size }: { id: string; size: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill={PLAIN.has(id) ? 'currentColor' : `#${logos[id].hex}`} fillRule="evenodd"><path d={logos[id].path} /></svg>
)

/** The logo Orbit has for an app id or a name, or nothing. */
export const logoOf = (app = '', name = '') => { const id = logos[app] ? app : brandKey(name); return logos[id] ? id : '' }

/** `app`: an id from the catalogue, when there is one. Otherwise the name says which service it is. `mark`: no tile, for headings and rows. */
export function Brand({ app = '', name = '', mark, plain }: { app?: string; name?: string; mark?: boolean; plain?: boolean }) {
  // `plain`: a stranger's server may call itself after a service, so its name earns no logo.
  const id = plain ? '' : logos[app] ? app : brandKey(name)
  if (mark) return id && logos[id] ? <span className="brandmark" aria-hidden="true"><Glyph id={id} size={16} /></span> : null
  return (
    <span className="brand" aria-hidden="true">
      {id && logos[id] ? <Glyph id={id} size={20} /> : name.slice(0, 1).toUpperCase()}
    </span>
  )
}
